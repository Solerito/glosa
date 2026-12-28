// Docker Compose: sus servicios y los nombres de las variables `${…}` que pide. Nunca sus valores,
// ni se sigue `extends` o `include`. El árbol no se convierte a objetos: se recorre.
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
import type { Claims, ManifestReader } from "./reader";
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
const SETTINGS = new Set(["profiles", "scale", "deploy", "replicas"]);

interface Walked {
  /** Los escalares que son valores, en orden. */
  values: Node[];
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

/**
 * Recorre el árbol sin recursión y suma cuánto ocuparía con los alias expandidos. `null` si pasa
 * del tope o un alias apunta a algo sin acabar.
 */
function walk(root: unknown): Walked | null {
  const walked: Walked = {
    values: [],
    anchors: new Map(),
    targets: new Map(),
    settings: new Map(),
  };
  const { values, anchors, targets } = walked;
  const sizes = new Map<string, number>();
  /** El tamaño de cada nodo abierto; el primero es el total. */
  const open = [0];
  const add = (size: number): boolean => {
    const last = open.length - 1;
    open[last] = (open[last] as number) + size;
    return (open[last] as number) <= MAX_NODES;
  };
  type Step = { node: unknown; isKey: boolean } | { close: Node | null };
  const pending: Step[] = [{ node: root, isKey: false }];

  for (let step = pending.pop(); step; step = pending.pop()) {
    if ("close" in step) {
      const size = open.pop() as number;
      const anchor = (step.close as { anchor?: string } | null)?.anchor;
      if (anchor) sizes.set(anchor, size);
      if (isMap(step.close)) walked.settings.set(step.close, settingsOf(step.close, walked));
      if (!add(size)) return null;
      continue;
    }
    const { node, isKey } = step;
    if (isAlias(node)) {
      const size = sizes.get(node.source);
      if (size === undefined || !add(size)) return null;
      targets.set(node, anchors.get(node.source) as Node);
    } else if (isScalar(node)) {
      if (node.anchor) {
        anchors.set(node.anchor, node);
        sizes.set(node.anchor, 1);
      }
      if (!isKey) values.push(node);
      if (!add(1)) return null;
    } else if (isMap(node) || isSeq(node)) {
      if (node.anchor) {
        anchors.set(node.anchor, node);
        sizes.delete(node.anchor);
      }
      open.push(1);
      pending.push({ close: node });
      for (let i = node.items.length - 1; i >= 0; i -= 1) {
        pending.push({ node: node.items[i], isKey });
      }
    } else if (isPair(node)) {
      pending.push({ node: node.value, isKey }, { node: node.key, isKey: true });
    }
  }
  return walked;
}

const NAME = /[A-Za-z_]\w*/y;
/** Lo que puede seguir al nombre dentro de las llaves. */
const AFTER_NAME = /\}|:?[-?+]/y;

/** Los `${NOMBRE}` de un trozo, incluidos los anidados. `$$` es un `$` escrito. */
function variables(raw: string): { name: string; start: number; end: number }[] {
  const found = [];
  for (let at = raw.indexOf("$"), next = 0; at >= 0; at = raw.indexOf("$", next)) {
    next = at + (raw.charAt(at + 1) === "$" ? 2 : 1);
    if (raw.charAt(at + 1) !== "{") continue;
    NAME.lastIndex = at + 2;
    const name = NAME.exec(raw)?.[0];
    if (name === undefined) continue;
    const end = at + 2 + name.length;
    AFTER_NAME.lastIndex = end;
    if (!AFTER_NAME.test(raw)) continue;
    // El trozo llega hasta la llave si va pegada: lo que sigue a `:-` es un valor.
    found.push({ name, start: at, end: raw.charAt(end) === "}" ? end + 1 : end });
  }
  return found;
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
 * Si `docker compose up` no lo arranca por sí solo: tiene algún perfil, o cero copias. Un número
 * que sale de una variable no dice cuántas.
 */
function isOnDemand(service: unknown, walked: Walked): boolean {
  const resolve = (node: unknown) => walked.targets.get(node) ?? node;
  const settings = walked.settings.get(resolve(service));
  if (!settings) return false;
  const profiles = resolve(settings.get("profiles"));
  if (isSeq(profiles) && profiles.items.length > 0) return true;
  const deploy = walked.settings.get(resolve(settings.get("deploy")));
  const copies = resolve(settings.get("scale") ?? deploy?.get("replicas"));
  return isScalar(copies) && copies.value === "0";
}

function read(text: string): Claims | null {
  const documents = parse(text);
  if (!documents) return null;
  const spans = spansOf(text);
  const claims: Claims = { docker: [], environment: [] };
  for (const { contents } of documents) {
    const walked = walk(contents);
    if (!walked) return null;
    for (const { key, value } of servicesOf(contents, walked.anchors)) {
      // `<<` mezcla otro mapa: no es un servicio.
      if (!isScalar(key) || typeof key.value !== "string" || !key.range) continue;
      const name = key.value.trim();
      if (name === "" || name === "<<" || name.includes("$")) continue;
      const span = spans(key.range[0], key.range[1]);
      const onDemand = isOnDemand(value, walked) ? { onDemand: true as const } : {};
      claims.docker?.push({ value: { kind: "service", name, ...onDemand }, span });
    }
    for (const { range } of walked.values) {
      if (!range) continue;
      const [start, end] = range;
      for (const variable of variables(text.slice(start, end))) {
        claims.environment?.push({
          value: { name: variable.name, hasExample: false },
          span: spans(start + variable.start, start + variable.end),
        });
      }
    }
  }
  return claims;
}

const FILE = /^(?:docker-compose.*|compose(?:\..*)?)\.ya?ml$/;

export const compose: ManifestReader = {
  names: ["compose.yaml", "docker-compose.yml"],
  matches: (name) => FILE.test(name),
  gives: ["docker", "environment"],
  read: ({ text }) => read(text),
};
