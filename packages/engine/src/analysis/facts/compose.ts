// Docker Compose: sus servicios y los nombres de las variables que pide. Nunca sus valores. `extends`
// se sigue dentro del mismo archivo; `include` no, y se apunta. El árbol no se convierte a objetos:
// se recorre.
import {
  Composer,
  type Document,
  isAlias,
  isMap,
  isPair,
  isScalar,
  isSeq,
  Lexer,
  type Node,
  Parser,
  type YAMLMap,
} from "yaml";
import { composeRead } from "../../model/conventions";
import type { FilePath } from "../../model/project";
import { COMMANDS, isKeyContext, readableBare, variables } from "./interpolation";
import type { Looked } from "./manifests";
import { folderOf } from "./merge";
import type { Claims, KeyJudge, ManifestReader, ManifestSource } from "./reader";
import { spansOf } from "./text";

/**
 * Topes de lo que se interpreta. Un Compose de verdad queda muy por debajo; sin ellos, 256 KB de
 * errores o de directivas tardan más de un segundo.
 */
const MAX_LEXEMES = 80_000;
const MAX_DEPTH = 64;
/** Nodos contando cada alias por lo que repite. */
const MAX_NODES = 200_000;

/** Los documentos del texto; `null` si está mal escrito o pasa de un tope. */
function parse(text: string): Document.Parsed[] | null {
  const parser = new Parser();
  const tokens = [];
  let count = 0;
  for (const lexeme of new Lexer().lex(text)) {
    count += 1;
    if (count > MAX_LEXEMES) return null;
    for (const token of parser.next(lexeme)) tokens.push(token);
    if (parser.stack.length > MAX_DEPTH) return null;
  }
  for (const token of parser.end()) tokens.push(token);
  // `failsafe`: todo son textos, sin convertir números ni fechas. Comparar las claves repetidas es
  // cuadrático.
  const composer = new Composer({ schema: "failsafe", uniqueKeys: false, logLevel: "silent" });
  const documents = [...composer.compose(tokens, true, text.length)];
  return documents.some(({ errors }) => errors.length > 0) ? null : documents;
}

/** De un mapa, lo que decide si `up` arranca un servicio, con lo que hereda con `<<`. */
type Settings = Map<string, unknown>;
const SETTINGS = new Set(["profiles", "scale", "deploy", "replicas", "extends", "service", "file"]);

/** Un escalar que es un valor, con bajo qué nombre está. */
interface Value {
  node: Node;
  /** La clave más cercana. */
  key: string;
  /** La entrada de delante, en una lista. */
  before: string;
}

interface Walked {
  /** Los escalares que son valores, en orden. */
  values: Value[];
  /** Los que un alias repite bajo un nombre de clave. */
  keyed: Set<unknown>;
  /** Y los que repite en una orden. */
  run: Set<unknown>;
  anchors: Map<string, Node>;
  /** A qué apuntaba cada alias donde está escrito: un ancla se puede volver a definir. */
  targets: Map<unknown, Node>;
  settings: Map<unknown, Settings>;
}

/**
 * Los de un mapa ya recorrido: los suyos y, donde no diga nada, los de lo que mezcla. Lo que mezcla
 * ya está recorrido, así que no hace falta volver a bajar.
 */
function settingsOf(map: YAMLMap, walked: Walked): Settings {
  const own: Settings = new Map();
  const merged: unknown[] = [];
  for (const { key, value } of map.items) {
    if (!isScalar(key) || typeof key.value !== "string") continue;
    if (key.value === "<<") merged.push(value);
    else if (SETTINGS.has(key.value)) own.set(key.value, value);
  }
  for (const value of merged) {
    const source = walked.targets.get(value) ?? value;
    for (const item of isSeq(source) ? source.items : [source]) {
      const found = walked.settings.get(walked.targets.get(item) ?? item);
      // Entre los mezclados, manda el primero.
      for (const [name, setting] of found ?? []) if (!own.has(name)) own.set(name, setting);
    }
  }
  return own;
}

/** Lo que repite un alias y, si es una lista, lo de dentro. Cada nodo, una sola vez. */
function mark(marked: Set<unknown>, root: unknown, targets: Walked["targets"]): void {
  const pending = [root];
  while (pending.length > 0) {
    const next = pending.pop();
    const node = targets.get(next) ?? next;
    if (marked.has(node)) continue;
    marked.add(node);
    if (isSeq(node)) for (const item of node.items) pending.push(item);
  }
}

/**
 * Recorre el árbol sin recursión y suma cuánto ocuparía con los alias expandidos. `null` si pasa
 * del tope o un alias apunta a algo sin acabar.
 */
function walk(root: unknown, holdsKey: KeyJudge): Walked | null {
  const walked: Walked = {
    values: [],
    keyed: new Set(),
    run: new Set(),
    anchors: new Map(),
    targets: new Map(),
    settings: new Map(),
  };
  const { values, keyed, run, anchors, targets } = walked;
  const sizes = new Map<string, number>();
  /** El tamaño de cada nodo abierto; el primero es el total. */
  const open = [0];
  const add = (size: number): boolean => {
    const last = open.length - 1;
    open[last] = (open[last] as number) + size;
    return (open[last] as number) <= MAX_NODES;
  };
  type Step = ({ node: unknown; isKey: boolean } & Omit<Value, "node">) | { close: Node | null };
  const pending: Step[] = [{ node: root, isKey: false, key: "", before: "" }];

  for (let step = pending.pop(); step; step = pending.pop()) {
    if ("close" in step) {
      const size = open.pop() as number;
      const anchor = (step.close as { anchor?: string } | null)?.anchor;
      if (anchor) sizes.set(anchor, size);
      if (isMap(step.close)) walked.settings.set(step.close, settingsOf(step.close, walked));
      if (!add(size)) return null;
      continue;
    }
    const { node, isKey, key, before } = step;
    if (isAlias(node)) {
      const size = sizes.get(node.source);
      if (size === undefined || !add(size)) return null;
      targets.set(node, anchors.get(node.source) as Node);
      const target = anchors.get(node.source);
      if (isKeyContext(holdsKey, key, before)) mark(keyed, target, targets);
      if (COMMANDS.has(key)) mark(run, target, targets);
    } else if (isScalar(node)) {
      if (node.anchor) {
        anchors.set(node.anchor, node);
        sizes.set(node.anchor, 1);
      }
      if (!isKey) values.push({ node, key, before });
      if (!add(1)) return null;
    } else if (isMap(node) || isSeq(node)) {
      if (node.anchor) {
        anchors.set(node.anchor, node);
        sizes.delete(node.anchor);
      }
      open.push(1);
      pending.push({ close: node });
      for (let i = node.items.length - 1; i >= 0; i -= 1) {
        const previous = node.items[i - 1];
        const word = isScalar(previous) ? String(previous.value) : "";
        pending.push({ node: node.items[i], isKey, key, before: word });
      }
    } else if (isPair(node)) {
      const name = isScalar(node.key) ? String(node.key.value) : key;
      pending.push(
        { node: node.value, isKey, key: name, before: "" },
        { node: node.key, isKey: true, key, before: "" },
      );
    }
  }
  return walked;
}

/** Los de `services`, que puede ser un alias. */
function servicesOf(root: unknown, anchors: Map<string, Node>): YAMLMap["items"] {
  if (!isMap(root)) return [];
  let services: unknown;
  for (const { key, value } of root.items) {
    if (isScalar(key) && key.value === "services") services = value;
  }
  if (isAlias(services)) services = anchors.get(services.source);
  return isMap(services) ? services.items : [];
}

/**
 * Lo que un archivo, con sus documentos en orden, dice de si `up` arranca un servicio. Ocupa lo
 * mismo con uno que con miles, así que no crece con ellos.
 */
export interface Layer {
  /** `!reset` u `!override` sobre el servicio: lo anterior no cuenta. */
  fresh?: true;
  /** `!reset` sobre el servicio: ya no está. */
  gone?: true;
  /** Los perfiles se suman; con `replaces`, quitan los anteriores. */
  profiles?: { any: boolean; replaces: boolean };
  /** `zero`: cero copias. `some`: otra cosa, o no se sabe. `unset`: se quitan las anteriores. */
  scale?: Copies;
  replicas?: Copies;
}
type Copies = "zero" | "some" | "unset";

const tagOf = (node: unknown): unknown => (node as { tag?: unknown } | null | undefined)?.tag;
const isReset = (node: unknown) => tagOf(node) === "!reset";
const isOverride = (node: unknown) => tagOf(node) === "!override";

/** `undefined` si no está escrito. Un número que sale de una variable no dice cuántas. */
function copiesOf(node: unknown): Copies | undefined {
  if (isReset(node)) return "unset";
  if (!isScalar(node) || node.value === null || node.value === "") return undefined;
  return node.value === "0" ? "zero" : "some";
}

function layerOf(service: unknown, walked: Walked): Layer {
  const resolve = (node: unknown) => walked.targets.get(node) ?? node;
  const node = resolve(service);
  if (isReset(node)) return { fresh: true, gone: true };
  const layer: Layer = isOverride(node) ? { fresh: true } : {};
  const settings = walked.settings.get(node);
  if (!settings) return layer;

  const profiles = resolve(settings.get("profiles"));
  if (profiles !== undefined) {
    const any = !isReset(profiles) && isSeq(profiles) && profiles.items.length > 0;
    layer.profiles = { any, replaces: isReset(profiles) || isOverride(profiles) };
  }
  const scale = copiesOf(resolve(settings.get("scale")));
  if (scale) layer.scale = scale;
  const deploy = resolve(settings.get("deploy"));
  const inside = isReset(deploy) ? undefined : walked.settings.get(deploy);
  const replicas = copiesOf(resolve(inside?.get("replicas")));
  if (replicas) layer.replicas = replicas;
  else if (isReset(deploy) || isOverride(deploy)) layer.replicas = "unset";
  return layer;
}

/**
 * De qué servicio de este archivo hereda con `extends`. `null`: lo quita. `undefined`: no lo dice, o
 * es de otro archivo y no se sigue.
 */
function baseOf(service: unknown, walked: Walked, file: string): string | null | undefined {
  const resolve = (node: unknown) => walked.targets.get(node) ?? node;
  const written = resolve(walked.settings.get(resolve(service))?.get("extends"));
  if (isReset(written)) return null;
  let name = written;
  if (isMap(written)) {
    const inside = walked.settings.get(written);
    const from = resolve(inside?.get("file"));
    const isOwn = isScalar(from) && (from.value === file || from.value === `./${file}`);
    if (from !== undefined && !isOwn) return undefined;
    name = resolve(inside?.get("service"));
  }
  return isScalar(name) && typeof name.value === "string" ? name.value.trim() : undefined;
}

/**
 * Cada servicio con lo que hereda. Un nombre que no está no añade nada, y un ciclo se corta. Cada
 * cadena se recorre una vez: lo ya resuelto no se vuelve a mirar.
 */
function extended(own: ReadonlyMap<string, Layer>, bases: ReadonlyMap<string, string>) {
  const done = new Map<string, Layer>();
  for (const first of own.keys()) {
    const chain = new Set<string>();
    let at: string | undefined = first;
    while (at !== undefined && own.has(at) && !done.has(at) && !chain.has(at)) {
      chain.add(at);
      at = bases.get(at);
    }
    let base = at === undefined ? undefined : done.get(at);
    for (const name of [...chain].reverse()) {
      const layer = own.get(name) as Layer;
      if (base && !base.gone && !layer.gone) {
        // Lo que se hereda no quita lo de otros archivos: eso lo dice el propio servicio.
        const { fresh: _, ...inherited } = base;
        const { fresh, ...written } = layer;
        base = { ...join(inherited, written), ...(fresh && { fresh }) };
      } else base = layer;
      done.set(name, base);
    }
  }
  return done;
}

/** Como junta Compose dos documentos: `after` sobre `before`. */
function join(before: Layer | undefined, after: Layer): Layer {
  if (!before || after.fresh) return after;
  // Quitado antes y declarado otra vez: vuelve sin lo que tenía.
  if (before.gone) return { ...after, fresh: true };
  const joined: Layer = { ...before, ...after };
  if (before.profiles && after.profiles && !after.profiles.replaces) {
    const { any, replaces } = before.profiles;
    joined.profiles = { any: any || after.profiles.any, replaces };
  }
  return joined;
}

/** Tiene algún perfil, o cero copias. `scale` manda sobre `replicas`. */
function isOnDemand({ profiles, scale, replicas }: Layer): boolean {
  if (profiles?.any) return true;
  return (scale && scale !== "unset" ? scale : replicas) === "zero";
}

type Service = { kind: "service" | "dockerfile"; name: string; layer?: Layer; onDemand?: true };

/**
 * Pone `onDemand` en los servicios que `up` lee y no arranca solo, juntando en cada carpeta el
 * archivo principal y su ajuste, y saca los que `!reset` quita. Lo de los demás archivos no cuenta.
 * `present`: los que hay, se hayan podido leer o no.
 */
export function withOnDemand(looked: readonly Looked[], present: ReadonlySet<FilePath>): Looked[] {
  const byPath = new Map(looked.map((one) => [one.path, one]));
  /** De cada archivo que `up` lee, lo que queda de cada servicio al juntarlos. */
  const read = new Map<FilePath, Map<string, Layer>>();
  for (const folder of new Set(looked.map(({ path }) => folderOf(path)))) {
    const inFolder = (name: string) => (folder === "" ? name : `${folder}/${name}`);
    const joined = new Map<string, Layer>();
    for (const name of composeRead((one) => present.has(inFolder(one)))) {
      const path = inFolder(name);
      read.set(path, joined);
      // Un documento ya juntado: el servicio se repite con la misma capa.
      const own = new Map<string, Layer>();
      for (const { value } of byPath.get(path)?.claims.docker ?? []) {
        const { name: service, layer } = value as Service;
        if (layer) own.set(service, layer);
      }
      for (const [service, layer] of own) joined.set(service, join(joined.get(service), layer));
    }
  }
  return looked.map((one) => {
    const { docker } = one.claims;
    if (!docker) return one;
    const joined = read.get(one.path);
    const claims = docker.flatMap(({ value, span }) => {
      const { layer, ...service } = value as Service;
      const layered = joined?.get(service.name);
      if (layer?.gone || layered?.gone) return [];
      const onDemand = layered && isOnDemand(layered) ? { onDemand: true as const } : {};
      return [{ value: { ...service, ...onDemand }, span }];
    });
    return { ...one, claims: { ...one.claims, docker: claims } };
  });
}

/** La clave `include` de la raíz, si trae algo. */
function includeKey(root: unknown, walked: Walked) {
  if (!isMap(root)) return null;
  for (const { key, value } of root.items) {
    if (!isScalar(key) || key.value !== "include") continue;
    const list = walked.targets.get(value) ?? value;
    const isEmpty = isSeq(list) ? list.items.length === 0 : isScalar(list) && !list.value;
    return isEmpty ? null : key;
  }
  return null;
}

function read({ path, text, isKeyName = () => true }: ManifestSource): Claims | null {
  const documents = parse(text);
  if (!documents) return null;
  const spans = spansOf(text);
  const claims: Claims = { docker: [], environment: [] };
  const services: { name: string; span: ReturnType<typeof spans> }[] = [];
  const layers = new Map<string, Layer>();
  const bases = new Map<string, string>();
  const file = path.slice(path.lastIndexOf("/") + 1);
  for (const { contents } of documents) {
    const walked = walk(contents, isKeyName);
    if (!walked) return null;
    const include = includeKey(contents, walked)?.range;
    if (include) claims.includes = [{ value: true, span: spans(include[0], include[1]) }];
    for (const { key, value } of servicesOf(contents, walked.anchors)) {
      // `<<` mezcla otro mapa: no es un servicio.
      if (!isScalar(key) || typeof key.value !== "string" || !key.range) continue;
      const name = key.value.trim();
      if (name === "" || name === "<<" || name.includes("$")) continue;
      services.push({ name, span: spans(key.range[0], key.range[1]) });
      const layer = layerOf(value, walked);
      layers.set(name, join(layers.get(name), layer));
      const base = baseOf(value, walked, file);
      if (layer.fresh || base === null) bases.delete(name);
      if (base) bases.set(name, base);
    }
    for (const { node, key, before } of walked.values) {
      if (!node.range || !isScalar(node)) continue;
      const [start, end] = node.range;
      const written = variables(text.slice(start, end));
      if (written.length === 0) continue;
      const place = { key, before, isKeyed: walked.keyed.has(node), isRun: walked.run.has(node) };
      const bare = readableBare(isKeyName, String(node.value), place);
      for (const variable of written) {
        if (!variable.isBraced && !bare.has(variable.name)) continue;
        claims.environment?.push({
          value: { name: variable.name, hasExample: false },
          span: spans(start + variable.start, start + variable.end),
        });
      }
    }
  }
  // La capa va con el servicio hasta que se juntan los archivos de la carpeta.
  const resolved = extended(layers, bases);
  claims.docker = services.map(({ name, span }) => {
    const value: Service = { kind: "service", name, layer: resolved.get(name) as Layer };
    return { value, span };
  });
  return claims;
}

const FILE = /^(?:docker-compose.*|compose(?:\..*)?)\.ya?ml$/;

export const compose: ManifestReader = {
  names: ["compose.yaml", "docker-compose.yml"],
  matches: (name) => FILE.test(name),
  gives: ["docker", "environment"],
  read,
};
