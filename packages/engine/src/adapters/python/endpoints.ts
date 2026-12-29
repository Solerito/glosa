// De lo apuntado a los enrutadores, endpoints y montajes de un archivo de FastAPI, Flask o Django
// (R12 a R17). Solo cuenta lo que se ve que viene de esos marcos; lo de un nombre importado del
// proyecto lo decide el enlazador, que sabe qué es en su archivo. Nada es recursivo.
import type { FilePath } from "../../model/project";
import { MAX_SYMBOLS } from "../shared/names";
import { type Chunk, codeOf, type Part, type PathValue, pathOf, Texts } from "../shared/route-path";
import { firstChildOf, namedChildren, type Range, type SyntaxNode } from "../shared/source";
import type {
  ExtractedEndpoint,
  HintedEndpoint,
  HintedMount,
  HintedVerbs,
  RawAlias,
  RawConstant,
  RawForward,
  RawMade,
  RawMount,
  RawPrefix,
  RawRouter,
  RawSole,
} from "../types";
import { chainOf } from "./annotations";
import type { Context, Draft } from "./context";
import { literalValue } from "./docstring";
import {
  type ClassInfo,
  find,
  fullName,
  MAX_WRITTEN,
  meaningOf,
  moduleOf,
  type Scope,
  typeOfName,
} from "./scopes";
import type { CallSite, Made, Usage } from "./usage";

/** Por archivo, de cada cosa (R25 de la 1.5). */
const MAX_ROUTES = 1_000;
/** Combinaciones que se prueban: listas repetidas dan millones de veces las mismas. */
const MAX_TRIES = 50_000;
/** Nodos que se miran de una expresión y elementos de una lista de métodos. */
const MAX_NODES = 100;
/** Envoltorios de una vista: `login_required(cache_page(60)(view))`. */
const MAX_WRAPPERS = 3;
/** Un nombre o un especificador más largo no se apunta: se repetiría en cada ruta. */
const MAX_NAME = 500;
/** Funciones distintas cuyo resultado puede devolver otra. */
const MAX_FORWARDS = 4;
/** Nombres que se siguen en `a = b`, `b = c`… */
const MAX_HOPS = 8;

/** Los marcos en los que una función puede declarar rutas sobre lo que recibe. */
const WEB_IMPORT = /^(?:flask|fastapi)(?:\.|$)/;

type Method = ExtractedEndpoint["method"];
type Framework = "fastapi" | "flask" | "django";

interface RouterKind {
  framework: Framework;
  isRoot: boolean;
}

const METHODS: readonly Method[] = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"];
const VERBS: ReadonlyMap<string, Method> = new Map(
  METHODS.map((method) => [method.toLowerCase(), method]),
);

/** Las llamadas de FastAPI a las que se les da la función como argumento. */
const ADDING: ReadonlySet<string> = new Set(["add_api_route", "add_api_websocket_route"]);
/** Las que declaran una ruta de `websocket`. No es un verbo: no vale en una lista de `methods`. */
const WEBSOCKET: ReadonlySet<string> = new Set(["websocket", "add_api_websocket_route"]);
/** Con las que se declara una ruta, en cualquiera de los dos marcos. */
const ROUTING: ReadonlySet<string> = new Set([
  ...VERBS.keys(),
  ...ADDING,
  "websocket",
  "route",
  "api_route",
  "add_url_rule",
]);

/** Qué crea cada nombre completo de los marcos. `isRoot`: es la aplicación. */
const ROUTERS: ReadonlyMap<string, RouterKind> = new Map(
  (
    [
      ["fastapi.FastAPI", "fastapi", true],
      ["fastapi.applications.FastAPI", "fastapi", true],
      ["fastapi.APIRouter", "fastapi", false],
      ["fastapi.routing.APIRouter", "fastapi", false],
      ["flask.Flask", "flask", true],
      ["flask.app.Flask", "flask", true],
      ["flask.Blueprint", "flask", false],
      ["flask.blueprints.Blueprint", "flask", false],
    ] as const
  ).map(([name, framework, isRoot]) => [name, { framework, isRoot }]),
);

const DJANGO: ReadonlyMap<string, "path" | "regex" | "include" | "admin"> = new Map([
  ["django.urls.path", "path"],
  ["django.urls.re_path", "regex"],
  ["django.conf.urls.url", "regex"],
  ["django.urls.include", "include"],
  ["django.conf.urls.include", "include"],
  ["django.contrib.admin.site.urls", "admin"],
]);

/** Los que montan otras aplicaciones de Werkzeug bajo sus prefijos. */
const DISPATCHERS: ReadonlySet<string> = new Set([
  "werkzeug.middleware.dispatcher.DispatcherMiddleware",
  "werkzeug.wsgi.DispatcherMiddleware",
]);

const HTTP_DECORATORS = "django.views.decorators.http.";
const SAFE_DECORATORS: ReadonlyMap<string, readonly Method[]> = new Map([
  [`${HTTP_DECORATORS}require_GET`, ["GET"]],
  [`${HTTP_DECORATORS}require_POST`, ["POST"]],
  [`${HTTP_DECORATORS}require_safe`, ["GET", "HEAD"]],
]);
const LISTED_DECORATORS: ReadonlySet<string> = new Set([
  `${HTTP_DECORATORS}require_http_methods`,
  "rest_framework.decorators.api_view",
]);

/** `{id}`, `{id:int}` y `{ruta:path}` de FastAPI. */
const BRACES = /\{\s*([\p{L}\p{N}_]+)\s*(?::\s*([\p{L}\p{N}_]+)\s*)?\}/gu;
/** `<id>`, `<int:id>` y `<path:ruta>` de Flask y Django. */
const ANGLES = /<(?:([^<>:]{1,100}):)?([^<>:/]{1,100})>/g;

const parameter = (name: string, converter: string | undefined) =>
  `${converter?.trim() === "path" ? "*" : ":"}${name}`;

const normalize = (literal: string) =>
  literal
    .replace(BRACES, (_, name: string, converter?: string) => parameter(name, converter))
    .replace(ANGLES, (_, converter: string | undefined, name: string) =>
      parameter(name, converter),
    );

const fullPath = (chunks: readonly Chunk[]) => pathOf(chunks, normalize);

/** El último; si según lo que corra es uno u otro, no se sabe. */
function samePrefix(prefixes: readonly (RawPrefix | undefined)[]): RawPrefix | undefined {
  const own = prefixes.at(-1);
  const written = (prefix: RawPrefix | undefined) => JSON.stringify(prefix ?? null);
  const last = written(own);
  if (prefixes.every((prefix) => written(prefix) === last)) return own;
  return { prefix: "/", prefixFrom: null, ...own, isExact: false };
}

/** El paréntesis que cierra el de `open`; -1 si no lo hay. */
function closingOf(text: string, open: number): number {
  let depth = 0;
  let inClass = false;
  for (let at = open; at < text.length; at += 1) {
    const char = text.charAt(at);
    if (char === "\\") at += 1;
    else if (inClass) inClass = char !== "]";
    else if (char === "[") inClass = true;
    else if (char === "(") depth += 1;
    else if (char === ")") {
      depth -= 1;
      if (depth === 0) return at;
    }
  }
  return -1;
}

/** De una expresión regular de `re_path`, la ruta; `null` si no se puede traducir. */
function translate(pattern: string): string | null {
  let text = pattern.startsWith("^") ? pattern.slice(1) : pattern;
  if (text.endsWith("\\Z")) text = text.slice(0, -2);
  else if (text.endsWith("$")) text = text.slice(0, -1);
  if (text.endsWith("/?")) text = text.slice(0, -2);
  let path = "";
  for (let at = 0; at < text.length; at += 1) {
    const char = text.charAt(at);
    if (char === "\\") {
      const next = text.charAt(at + 1);
      if (!".-/_".includes(next) || next === "") return null;
      path += next;
      at += 1;
    } else if (text.startsWith("(?P<", at)) {
      const end = closingOf(text, at);
      const named = text.indexOf(">", at);
      if (end < 0 || named < 0 || named > end) return null;
      path += `:${text.slice(at + 4, named)}`;
      at = end;
    } else if ("()[]{}*+?|^$.".includes(char)) return null;
    else path += char;
  }
  return path;
}

interface Target {
  /** `null`: lo sabe quien lo declara, en otro archivo. */
  framework: Framework | null;
  router: string;
  isRoot: boolean;
}

/** Lo que un nombre de un ámbito declara como aplicación o enrutador. */
interface Declared {
  /** En orden: cada uso es del último que hay antes. */
  list: { at: number; target: Target }[];
  /** Dónde se asignan. */
  positions: Set<number>;
  /** Además se le da otra cosa: sus rutas no son seguras. */
  isDoubtful: boolean;
}

/** El enrutador al que se refiere una expresión. */
type Referred = Target & { isDoubtful: boolean; isReceived?: boolean; isBare?: boolean };

export interface Routes {
  routers: RawRouter[];
  /** `draft`: quien lo atiende, si es un símbolo del archivo. */
  endpoints: { endpoint: ExtractedEndpoint; draft: Draft | null }[];
  mounts: RawMount[];
  constants: RawConstant[];
  verbs: ({ draft: Draft } & Omit<HintedVerbs, "symbol">)[];
  made: RawMade[];
  returned: string[];
  unsure: string[];
  sole: RawSole[];
  forwards: RawForward[];
  aliases: RawAlias[];
  complete: boolean;
}

interface Arguments {
  positional: SyntaxNode[];
  named: Map<string, SyntaxNode>;
  /** Lleva `**opciones`: puede traer cualquier argumento de los que no están escritos. */
  hasSplat: boolean;
}

type Handler = ExtractedEndpoint["handler"];

/** Lo que un nombre guarda de `V.as_view(…)`, o lo escrito en el sitio. */
interface Held {
  node: SyntaxNode;
  /** Desde donde se lee. */
  scope: Scope;
  /** Puede no ser lo que hay: el nombre recibe más de un valor, o según una condición. */
  isDoubtful: boolean;
}

/** Un elemento de una lista de rutas de Django, pendiente de mirar. */
interface Listed {
  node: SyntaxNode;
  router: string;
  /** Lo envuelve algo que no se sabe qué hace, como `i18n_patterns`. */
  isInexact: boolean;
}

class Builder {
  private readonly context: Context;
  private readonly usage: Usage;
  private readonly path: FilePath;
  private readonly module: Scope;
  readonly routes: Routes = {
    routers: [],
    endpoints: [],
    mounts: [],
    constants: [],
    verbs: [],
    made: [],
    returned: [],
    unsure: [],
    sole: [],
    forwards: [],
    aliases: [],
    complete: true,
  };
  /** Los enrutadores de cada ámbito, por el nombre de su variable. */
  private readonly declared = new Map<Scope, Map<string, Declared>>();
  /** Los que cada clase guarda en `self`, por el nombre del atributo. */
  private readonly saved = new Map<ClassInfo, Map<string, Referred>>();
  /** Lo que es lo que da una llamada, por el nombre: uno por cada uno. */
  private readonly mades = new Map<string, RawMade>();
  /** No han cabido todos los otros nombres. */
  private isCut = false;
  /** El archivo importa Flask o FastAPI. */
  private isWeb: boolean | undefined;
  private functionNames: Set<string> | undefined;
  private aliased: Map<Scope, Map<string, Usage["aliases"][number]>> | undefined;
  /** Lo que guarda una vista ya hecha, por ámbito y nombre, en orden. */
  private views: Map<Scope, Map<string, Made[]>> | undefined;
  private wrappers: Map<Scope, Map<string, SyntaxNode>> | undefined;
  /** Cuántos llevan ya cada nombre: dos de sitios distintos no pueden compartirlo. */
  private readonly taken = new Map<string, number>();
  private readonly routers = new Map<string, RawRouter>();
  private readonly seen = new Set<string>();
  private tries = 0;
  /** Las constantes de texto del módulo: lo que se les asigna, si solo se les asigna una vez. */
  private readonly values: Map<string, SyntaxNode | null>;
  private readonly keys = new Map<string, number>();
  private readonly texts: Texts;

  constructor(context: Context, usage: Usage, path: FilePath, root: SyntaxNode) {
    this.context = context;
    this.usage = usage;
    this.path = path;
    this.module = usage.module;
    this.values = assigned(context, root);
    // Solo es constante lo que no cambia en ningún sitio: ni en un `if`, ni con `global`, ni en un
    // `for`.
    for (const name of this.values.keys()) {
      const bound = this.module.names.get(name);
      if (bound?.writes !== 1 || bound.imports.length > 0 || bound.isDefinition) {
        this.values.set(name, null);
      }
    }
    this.texts = new Texts((name) => {
      const value = this.values.get(name);
      return value ? this.partsOf(value, this.module) : null;
    });
  }

  private text(node: SyntaxNode): string {
    return this.context.text(node);
  }

  // -----------------------------------------------------------------------------------------------
  // Nombres

  private fullName(scope: Scope, node: SyntaxNode | null): string | null {
    const chain = node && chainOf(this.context.source, node);
    return chain ? fullName(scope, chain) : null;
  }

  /** La función de primer nivel o el módulo desde el que se ve `scope`. */
  private localName(scope: Scope, name: string): string {
    return scope.kind === "module" ? name : `${scope.fn}/${name}`;
  }

  // -----------------------------------------------------------------------------------------------
  // Texto de las rutas

  private partsOf(written: SyntaxNode, scope: Scope): Part[] {
    const { source } = this.context;
    const parts: Part[] = [];
    const pending: (SyntaxNode | string)[] = [written];
    let looked = 0;
    for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
      looked += 1;
      if (looked > MAX_NODES) return [{ kind: "code", code: codeOf(source, written) }];
      if (typeof next === "string") {
        parts.push({ kind: "text", text: next });
        continue;
      }
      const node = next;
      const unknown = () => parts.push({ kind: "code", code: codeOf(source, node) });
      const fixed = literalValue(source, node);
      if (fixed !== null) parts.push({ kind: "text", text: fixed.slice(0, MAX_NAME + 1) });
      else if (node.type === "string") {
        if (!this.formatted(node, pending)) unknown();
      } else if (node.type === "concatenated_string" || node.type === "parenthesized_expression") {
        pending.push(...namedChildren(node).slice(0, MAX_NODES).reverse());
      } else if (node.type === "binary_operator") {
        const left = node.childForFieldName("left");
        const right = node.childForFieldName("right");
        if (node.childForFieldName("operator")?.type === "+" && left && right) {
          pending.push(right, left);
        } else unknown();
      } else if (node.type === "identifier") {
        const name = this.text(node);
        const found = find(scope, name);
        if (found && found !== this.module) unknown();
        else {
          let key = this.keys.get(name);
          if (key === undefined) {
            key = this.keys.size;
            this.keys.set(name, key);
          }
          parts.push({ kind: "name", name, key, code: codeOf(source, node) });
        }
      } else unknown();
    }
    return parts;
  }

  /** Los trozos de un `f"…"`, al revés, que es como se sacan de la pila. `false` si no lo es. */
  private formatted(node: SyntaxNode, pending: (SyntaxNode | string)[]): boolean {
    const { source } = this.context;
    const start = node.children[0];
    const end = node.children.at(-1);
    if (start?.type !== "string_start" || end?.type !== "string_end") return false;
    if (!/^[rR]?[fF][rR]?["']/.test(source.slice(start.startIndex, start.endIndex))) return false;
    const found: (SyntaxNode | string)[] = [];
    let at = start.endIndex;
    const literal = (to: number) =>
      source
        .slice(at, Math.max(at, Math.min(to, at + MAX_NAME + 1)))
        .replaceAll("{{", "{")
        .replaceAll("}}", "}");
    for (const child of node.namedChildren) {
      if (child.type !== "interpolation") continue;
      found.push(literal(child.startIndex));
      const inner = child.childForFieldName("expression") ?? firstChildOf(child);
      if (inner) found.push(inner);
      at = child.endIndex;
      if (found.length > MAX_NODES) return false;
    }
    found.push(literal(end.startIndex));
    for (let i = found.length - 1; i >= 0; i -= 1) pending.push(found[i] as SyntaxNode | string);
    return true;
  }

  private chunks(written: SyntaxNode, scope: Scope): Chunk[] {
    return this.texts.resolve(this.partsOf(written, scope));
  }

  private value(written: SyntaxNode, scope: Scope): PathValue {
    return fullPath(this.chunks(written, scope));
  }

  /** El prefijo escrito en un argumento, con el nombre de otro archivo que puede serlo. */
  private prefix(written: SyntaxNode | undefined, scope: Scope): RawPrefix {
    if (!written || written.type === "none") {
      return { prefix: "/", prefixFrom: null, isExact: true };
    }
    const { path, isExact } = this.value(written, scope);
    const chain = isExact ? null : chainOf(this.context.source, written);
    const from = chain && this.isImported(scope, chain[0] as string) ? chain.join(".") : null;
    return {
      prefix: path,
      prefixFrom: from !== null && from.length <= MAX_NAME ? from : null,
      isExact,
    };
  }

  private isImported(scope: Scope, root: string): boolean {
    return meaningOf(scope, root).kind === "import";
  }

  // -----------------------------------------------------------------------------------------------
  // Enrutadores

  private record(scope: Scope, name: string, at: number, target: Target): void {
    let names = this.declared.get(scope);
    if (!names) {
      names = new Map();
      this.declared.set(scope, names);
    }
    let found = names.get(name);
    if (!found) {
      found = { list: [], positions: new Set(), isDoubtful: false };
      names.set(name, found);
    }
    found.list.push({ at, target });
    found.positions.add(at);
  }

  /** Un nombre de enrutador que no lleve ya otro. */
  private unique(name: string): string {
    const count = (this.taken.get(name) ?? 0) + 1;
    this.taken.set(name, count);
    return count === 1 ? name : `${name}~${count}`;
  }

  private addRouter(router: RawRouter): void {
    const known = this.routers.get(router.name);
    if (known) {
      known.isRoot ||= router.isRoot;
      return;
    }
    if (this.routers.size >= MAX_ROUTES) {
      this.routes.complete = false;
      return;
    }
    this.routers.set(router.name, router);
    this.routes.routers.push(router);
  }

  /** Las clases del archivo que heredan de una aplicación o de un enrutador de los marcos. */
  private subclasses(): Map<string, RouterKind> {
    const found = new Map<string, RouterKind>();
    // En el orden del archivo: la base va antes que quien la hereda.
    for (const { kind, base, name, scope, owner } of this.usage.uses) {
      if (kind !== "extends" || !owner || scope !== this.module) continue;
      const chain = base.kind === "chain" ? [...base.parts, name] : [name];
      const full = fullName(scope, chain);
      const router =
        full === null ? (chain.length === 1 ? found.get(name) : undefined) : ROUTERS.get(full);
      if (router) found.set(owner.name, router);
    }
    return found;
  }

  /** Qué crea lo que se llama: algo de los marcos o una clase del archivo que lo hereda. */
  private creates(
    scope: Scope,
    callee: SyntaxNode | null,
    subclasses: ReadonlyMap<string, RouterKind>,
  ): RouterKind | undefined {
    const full = this.fullName(scope, callee);
    if (full !== null) return ROUTERS.get(full);
    if (callee?.type !== "identifier") return undefined;
    const name = this.text(callee);
    return find(scope, name) === this.module ? subclasses.get(name) : undefined;
  }

  declareRouters(): void {
    const returned = new Map<Scope, { names: Set<string>; isOther: boolean }>();
    for (const { scope, name } of this.usage.returns) {
      let found = returned.get(scope);
      if (!found) {
        found = { names: new Set(), isOther: false };
        returned.set(scope, found);
      }
      if (name === null) found.isOther = true;
      else found.names.add(name);
    }
    /** Las funciones del archivo que devuelven un enrutador. */
    const creators = new Map<string, Target>();
    /** Los que se devuelven, con si lo que da su función puede ser otra cosa. */
    const given: { scope: Scope; name: string; router: string; isOther: boolean }[] = [];
    const creations = this.creations();
    const ofModule = creations.get(this.module);
    /** Cuántas `def` hay de cada nombre: con dos, según lo que corra es una u otra. */
    const defined = new Map<string, number>();
    for (const scope of this.usage.functions) {
      if (!isCallableScope(scope) || !(returned.has(scope) || creations.has(scope))) continue;
      defined.set(scope.fn, (defined.get(scope.fn) ?? 0) + 1);
    }
    this.declareForwards(creations, defined);
    for (const [scope, names] of creations) {
      // A las de primer nivel y a los métodos de sus clases se les puede llamar desde fuera.
      const isCallable = isCallableScope(scope);
      const returns = returned.get(scope);
      const written = [...(returns?.names ?? [])];
      // Devuelve algo que se sabe lo que es: un enrutador suyo, lo que recibe o uno del módulo.
      const isSeen = written.some(
        (name) =>
          names.has(name) ||
          (scope.names.has(name) ? scope.names.get(name)?.writes === 0 : !!ofModule?.has(name)),
      );
      // Además de los suyos, puede dar otra cosa; y con dos suyos no se sabe cuál.
      const mine = written.filter((name) => names.has(name)).length;
      const isTwice = (defined.get(scope.fn) ?? 0) > 1;
      const isOther = returns?.isOther === true || mine < written.length || mine > 1 || isTwice;
      let sole: string | null = null;
      let shared: { router: string; own: RawPrefix | undefined } | null = null;
      for (const [name, list] of names) {
        // El que devuelve una de ellas se conoce fuera por el nombre de esta.
        const isCreated = isCallable && returns?.names.has(name) === true;
        const plain = isCreated ? scope.fn : this.localName(scope, name);
        const found = this.declareName(scope, name, plain, list, isCreated ? shared : null);
        const { router } = found.target;
        if (isCreated) {
          shared ??= { router, own: found.own };
          creators.set(scope.fn, found.target);
          this.routes.returned.push(router);
          // Con una condición puede ser el que se crea o el que ya había.
          const isMaybe = list.some(({ isSkippable }) => isSkippable);
          given.push({ scope, name, router, isOther: isOther || isMaybe });
        } else if (isCallable && names.size === 1) sole = router;
      }
      // Solo es el último recurso: si se ve lo que devuelve, es eso.
      if (sole !== null && !isSeen && this.routers.has(sole)) {
        this.routes.sole.push({ maker: scope.fn, name: sole });
      }
    }
    this.declareMade(creators);
    this.declareParameters();
    this.declareAliases();
    this.declareSaved();
    for (const { scope, name, router, isOther } of given) {
      const writes = scope.names.get(name)?.writes ?? 0;
      const isDoubtful = this.declared.get(scope)?.get(name)?.isDoubtful === true;
      if (isOther || writes > 1 || isDoubtful) this.routes.unsure.push(router);
    }
    this.routes.made = [...this.mades.values()];
  }

  /**
   * ¿Puede dar un enrutador? En un archivo que no importa un marco, solo una llamada sin argumentos a
   * algo importado o a una función del archivo: `return repr(x)` no lo es.
   */
  private mayForward(scope: Scope, call: SyntaxNode, chain: readonly string[]): boolean {
    const [root = ""] = chain;
    const { kind } = meaningOf(scope, root);
    if (kind === "local" || kind === "unsafe") return false;
    if (this.importsWeb()) return true;
    const { positional, named, hasSplat } = this.argumentsOf(call);
    if (positional.length > 0 || named.size > 0 || hasSplat) return false;
    this.functionNames ??= new Set(this.usage.functions.map(({ fn }) => fn));
    return kind === "import" || (chain.length === 1 && this.functionNames.has(root));
  }

  private importsWeb(): boolean {
    this.isWeb ??= this.usage.imports.some(({ specifier }) => WEB_IMPORT.test(specifier));
    return this.isWeb;
  }

  /**
   * `return base()`, o `r = base(); return r`: lo que da la función es lo que dé la otra. Solo de
   * las que no crean ningún enrutador suyo.
   */
  private declareForwards(
    creations: ReadonlyMap<Scope, unknown>,
    defined: ReadonlyMap<string, number>,
  ): void {
    const subclasses = this.subclasses();
    const stored = new Map<Scope, Map<string, Made>>();
    for (const made of this.usage.made) {
      if (made.scope === this.module) continue;
      let names = stored.get(made.scope);
      if (!names) {
        names = new Map();
        stored.set(made.scope, names);
      }
      names.set(made.name, made);
    }
    const found = new Map<Scope, { makers: Set<string>; isMixed: boolean }>();
    for (const { scope, name, call } of this.usage.returns) {
      if (creations.has(scope) || !isCallableScope(scope)) continue;
      let entry = found.get(scope);
      if (!entry) {
        entry = { makers: new Set(), isMixed: false };
        found.set(scope, entry);
      }
      const saved = name === null ? undefined : stored.get(scope)?.get(name);
      const made = call ?? saved?.call;
      const callee = made?.childForFieldName("function") ?? null;
      const chain = callee && chainOf(this.context.source, callee);
      const maker =
        made &&
        chain &&
        !this.creates(scope, callee, subclasses) &&
        this.mayForward(scope, made, chain)
          ? chain.join(".")
          : null;
      if (maker === null || maker.length > MAX_NAME) entry.isMixed = true;
      else if (entry.makers.size < MAX_FORWARDS) entry.makers.add(maker);
      const isWritten = !!saved && (scope.names.get(saved.name)?.writes ?? 0) > 1;
      if (isWritten || saved?.isSkippable) entry.isMixed = true;
    }
    for (const [scope, { makers, isMixed }] of found) {
      const isUnsure = isMixed || makers.size > 1 || (defined.get(scope.fn) ?? 0) > 1;
      for (const maker of makers) {
        if (this.routes.forwards.length >= MAX_SYMBOLS) return;
        this.routes.forwards.push({ name: scope.fn, maker, ...(isUnsure && { isUnsure }) });
      }
    }
  }

  /** `r = r0` y `app = application = Flask(…)`: otro nombre del mismo enrutador. */
  private declareAliases(): void {
    this.settle();
    const doubtful: Declared[] = [];
    /** Los que ya se sabe que pueden ser otro: lo que se copie de ellos, también. */
    const shaky = new Set<Declared>();
    // Los de algo que no se sabe si es un enrutador no quitan el sitio a los que sí.
    let sure = 0;
    let others = 0;
    this.isCut = this.usage.aliasesCut === true;
    for (const { name, scope, of, from, at, isConditional } of this.usage.aliases) {
      if (name === of || name.length > MAX_NAME) continue;
      const source = find(from, of);
      const known = source && this.declaredAt(from, source, of, at);
      const isImported = !known && meaningOf(from, of).kind === "import";
      // Puede ser lo que dé una función de otro archivo: lo sabe el enlazador.
      const isMade = !known && !isImported && source === this.module && this.isMade(of);
      if (known) {
        const { framework, router, isRoot } = known;
        this.record(scope, name, at, { framework, router, isRoot });
      } else if (isImported) {
        this.record(scope, name, at, { framework: null, router: of, isRoot: false });
      } else if (!isMade) continue;
      // Con dos valores no se sabe de cuál es otro nombre, y con una condición, si lo es.
      const copied = source && this.declared.get(source)?.get(of);
      const isTwice =
        isConditional ||
        (scope.names.get(name)?.writes ?? 0) > 1 ||
        (!!copied && shaky.has(copied));
      const own = this.declared.get(scope)?.get(name);
      if (own && (isTwice || known?.isDoubtful)) shaky.add(own);
      if (scope === this.module) {
        if ((known ? ++sure : ++others) <= MAX_SYMBOLS) {
          this.routes.aliases.push({ name, of: known?.router ?? of });
          if (isTwice) this.routes.unsure.push(name);
        } else this.isCut = true;
      }
      const declared = this.declared.get(scope)?.get(name);
      if (!declared) continue;
      declared.list.sort((a, b) => a.at - b.at);
      if (known?.isDoubtful || isTwice) doubtful.push(declared);
    }
    this.settle();
    for (const declared of doubtful) declared.isDoubtful = true;
  }

  /** Lo que no ha cabido de los otros nombres solo importa si el archivo tiene rutas. */
  cuts(): void {
    const { routers, mounts, endpoints } = this.routes;
    const hasRoutes = routers.length + mounts.length + endpoints.length > 0;
    if (this.isCut && hasRoutes) this.routes.complete = false;
  }

  private isMade(name: string): boolean {
    return this.mades.has(name);
  }

  /**
   * `app = create_app()`: cada constante es un enrutador suyo, que es el que devuelva la función.
   * Con la función en otro archivo, lo busca el enlazador.
   */
  private declareMade(creators: ReadonlyMap<string, Target>): void {
    const subclasses = this.subclasses();
    const own = new Map<string, Target>();
    for (const { name, scope, call, at } of this.usage.made) {
      // Fuera del módulo solo importan las funciones del archivo.
      if (scope !== this.module && creators.size === 0) continue;
      const callee = call.childForFieldName("function");
      const chain = callee && chainOf(this.context.source, callee);
      if (!chain || name.length > MAX_NAME || this.creates(scope, callee, subclasses)) continue;
      const [root = ""] = chain;
      const isLocal = chain.length === 1 && find(scope, root) === this.module;
      const creator = isLocal ? creators.get(root) : undefined;
      const isUnsure = (scope.names.get(name)?.writes ?? 0) > 1;
      if (!creator) {
        if (scope === this.module) this.addMade(name, chain.join("."), isUnsure);
        continue;
      }
      const plain = this.localName(scope, name);
      let target = own.get(`${plain} ${root}`);
      if (!target) {
        target = { ...creator, router: this.unique(plain) };
        own.set(`${plain} ${root}`, target);
        this.addRouterFor(target);
        this.addMade(target.router, root, isUnsure);
      }
      this.record(scope, name, at, target);
    }
  }

  /** El tope no es más estrecho que el de símbolos, que ya avisa. */
  private addMade(name: string, maker: string, isUnsure: boolean): void {
    if (maker.length > MAX_NAME) return;
    const known = this.mades.get(name);
    if (known) {
      if (known.maker !== maker) known.isUnsure = true;
    } else if (this.mades.size < MAX_SYMBOLS) {
      this.mades.set(name, { name, maker, ...(isUnsure && { isUnsure }) });
    }
  }

  /** Lo que crea algo de los marcos, por el nombre al que se asigna y en orden. */
  private creations() {
    const subclasses = this.subclasses();
    const found = new Map<Scope, Map<string, (Made & { kind: RouterKind })[]>>();
    for (const made of this.usage.made) {
      const { name, scope, call } = made;
      const kind = this.creates(scope, call.childForFieldName("function"), subclasses);
      if (!kind || name.length > MAX_NAME) continue;
      let names = found.get(scope);
      if (!names) {
        names = new Map();
        found.set(scope, names);
      }
      const list = names.get(name);
      if (list) list.push({ ...made, kind });
      else names.set(name, [{ ...made, kind }]);
    }
    return found;
  }

  private ownPrefix(call: SyntaxNode, kind: RouterKind, scope: Scope): RawPrefix | undefined {
    if (kind.isRoot) return undefined;
    const { named, hasSplat } = this.argumentsOf(call);
    const argument = named.get(kind.framework === "fastapi" ? "prefix" : "url_prefix");
    if (argument) return this.prefix(argument, scope);
    return hasSplat ? { prefix: "/", prefixFrom: null, isExact: false } : undefined;
  }

  /**
   * Con varias creaciones seguidas, cada una es un enrutador y la última lleva el nombre; según una
   * condición, son el mismo, y con prefijos distintos no se sabe el suyo.
   */
  private declareName(
    scope: Scope,
    name: string,
    plain: string,
    list: readonly (Made & { kind: RouterKind })[],
    /** El que ya devuelve la función: con el mismo prefijo, los dos llevan su nombre. */
    shared: { router: string; own: RawPrefix | undefined } | null,
  ): { target: Target; own: RawPrefix | undefined } {
    const last = list.at(-1) as Made & { kind: RouterKind };
    const isOne = list.some(({ isConditional }) => isConditional);
    const prefixes = list.map(({ call, kind }) => this.ownPrefix(call, kind, scope));
    const own = isOne ? samePrefix(prefixes) : prefixes.at(-1);
    const isShared = shared && JSON.stringify(shared.own) === JSON.stringify(own);
    const unique = isShared ? shared.router : this.unique(plain);
    let target: Target = { ...last.kind, router: unique };
    for (const [index, { at, kind }] of list.entries()) {
      const isLast = index === list.length - 1;
      if (!isOne && !isLast) {
        target = { ...kind, router: `${unique}/${index + 1}` };
        this.addRouterFor(target, prefixes[index]);
      } else target = { ...last.kind, router: unique };
      this.record(scope, name, at, target);
    }
    this.addRouterFor(target, own);
    return { target, own };
  }

  private addRouterFor({ router, framework, isRoot }: Target, own?: RawPrefix): void {
    this.addRouter({
      name: router,
      framework: framework as Framework,
      isRoot,
      ...(own && { own }),
    });
  }

  /** `def register(app: FastAPI)`. */
  private declareParameters(): void {
    for (const scope of this.usage.functions) {
      for (const [name, bound] of scope.names) {
        if (typeof bound.annotation !== "string") continue;
        const type = typeOfName(scope, name);
        const full = type === null ? null : fullName(scope, type.split("."));
        const kind = full === null ? undefined : ROUTERS.get(full);
        if (!kind) continue;
        const target = { ...kind, router: this.unique(`${scope.fn}/${name}`) };
        this.record(scope, name, -1, target);
        this.addRouterFor(target);
      }
    }
  }

  /**
   * `self.router = APIRouter()` (R10 de la 3.7): uno por clase y atributo, se cree donde se cree.
   * Solo de FastAPI.
   */
  private declareSaved(): void {
    const subclasses = this.subclasses();
    type Creation = Usage["saved"][number] & { kind: RouterKind };
    const found = new Map<ClassInfo, Map<string, Creation[]>>();
    for (const made of this.usage.saved) {
      const { cls, name, scope, call } = made;
      const kind = this.creates(scope, call.childForFieldName("function"), subclasses);
      if (kind?.framework !== "fastapi") continue;
      let names = found.get(cls);
      if (!names) {
        names = new Map();
        found.set(cls, names);
      }
      const list = names.get(name);
      if (list) list.push({ ...made, kind });
      else names.set(name, [{ ...made, kind }]);
    }
    for (const [cls, names] of found) {
      const routers = new Map<string, Referred>();
      this.saved.set(cls, routers);
      for (const [name, list] of names) {
        const bound = cls.attributes.get(name);
        const positions = new Set(list.map(({ at }) => at));
        // Además se le da otra cosa: como con un nombre del módulo, sus rutas no son seguras.
        const isDoubtful =
          !!bound &&
          (bound.aliases.length > 0 ||
            bound.writes > MAX_WRITTEN ||
            bound.written.some((at) => !positions.has(at)));
        const target: Target = {
          framework: "fastapi",
          // Con una `/` no se busca desde otro archivo, y los paréntesis no son de ningún nombre.
          router: this.unique("(self)/"),
          isRoot: list.every(({ kind }) => kind.isRoot),
        };
        const prefixes = list.map(({ call, kind, scope }) => this.ownPrefix(call, kind, scope));
        this.addRouterFor(target, samePrefix(prefixes));
        routers.set(name, { ...target, isDoubtful });
      }
    }
  }

  /** La clase, si `self.x` es de verdad del objeto del método en el que está. */
  private classOf(scope: Scope, chain: readonly string[]): ClassInfo | null {
    const [root = ""] = chain;
    if (chain.length !== 2) return null;
    const found = find(scope, root);
    const isSelf = found?.self === root && (found.names.get(root)?.writes ?? 0) === 0;
    return isSelf ? found.cls : null;
  }

  /** El enrutador que hay en `self.x`, si la clase lo crea. */
  private savedTarget(scope: Scope, node: SyntaxNode | null): Referred | null {
    const chain = node && chainOf(this.context.source, node);
    const cls = chain && this.classOf(scope, chain);
    return cls ? (this.saved.get(cls)?.get(chain[1] as string) ?? null) : null;
  }

  /** En orden, y marcados los nombres a los que además se les da otra cosa. */
  private settle(): void {
    for (const [scope, names] of this.declared) {
      for (const [name, declared] of names) {
        declared.list.sort((a, b) => a.at - b.at);
        const bound = scope.names.get(name);
        declared.isDoubtful =
          !!bound &&
          (bound.imports.length > 0 ||
            bound.isDefinition ||
            bound.writes > MAX_WRITTEN ||
            bound.written.some((at) => !declared.positions.has(at)));
      }
    }
  }

  /** El enrutador que hay en `name` en esa posición; dentro de una función, el último del módulo. */
  private declaredAt(scope: Scope, found: Scope, name: string, position: number): Referred | null {
    const declared = this.declared.get(found)?.get(name);
    if (!declared) return null;
    const { list, isDoubtful } = declared;
    let from = 0;
    let to = list.length;
    if (found === scope) {
      // Búsqueda binaria: un archivo puede redefinir miles de veces el mismo nombre.
      while (from < to) {
        const middle = (from + to) >> 1;
        if ((list[middle]?.at ?? 0) <= position) from = middle + 1;
        else to = middle;
      }
    } else from = list.length;
    const picked = list[Math.max(from - 1, 0)];
    return picked ? { ...picked.target, isDoubtful } : null;
  }

  /** A qué enrutador se refiere `a` o `a.b`. `null`: no es ninguno. */
  private target(scope: Scope, node: SyntaxNode | null): Referred | null {
    const chain = node && chainOf(this.context.source, node);
    if (!node || !chain) return null;
    const name = chain.join(".");
    if (name.length > MAX_NAME) return null;
    const [root = ""] = chain;
    const found = find(scope, root);
    if (found && chain.length === 1) {
      const known = this.declaredAt(scope, found, root, node.startIndex);
      if (known) return known;
    }
    const unknown = { framework: null, router: name, isRoot: false, isDoubtful: false };
    const meaning = meaningOf(scope, root);
    switch (meaning.kind) {
      case "import":
        return unknown;
      case "global":
        return chain.length > 1 && fullName(scope, chain) !== null ? unknown : null;
      case "module":
        // Una variable del módulo que no se sabe qué es: quizá la creó una función de otro archivo.
        return chain.length === 1 && !meaning.bound.isDefinition ? unknown : null;
      default:
        return null;
    }
  }

  // -----------------------------------------------------------------------------------------------
  // Rutas y montajes

  private argumentsOf(call: SyntaxNode): Arguments {
    const found: Arguments = { positional: [], named: new Map(), hasSplat: false };
    const list = call.childForFieldName("arguments");
    for (const argument of list?.namedChildren ?? []) {
      if (argument.type === "keyword_argument") {
        const name = argument.childForFieldName("name");
        const value = argument.childForFieldName("value");
        if (name && value) found.named.set(this.text(name), value);
      } else if (argument.type === "dictionary_splat") {
        found.hasSplat = true;
      } else if (argument.type !== "comment" && found.positional.length < MAX_NODES) {
        found.positional.push(argument);
      }
    }
    return found;
  }

  /** Del nombre de lo que se llama al final de sus argumentos. */
  private rangeOf(call: SyntaxNode, name: SyntaxNode): Range {
    return { start: name.startIndex, end: call.endIndex };
  }

  private addEndpoint(
    endpoint: Omit<HintedEndpoint, "at" | "handlerId">,
    range: Range,
    draft: Draft | null,
  ): boolean {
    this.tries += 1;
    if (this.tries > MAX_TRIES) {
      this.routes.complete = false;
      return false;
    }
    const { method, path, router } = endpoint;
    const key = JSON.stringify([range.start, method, path, router]);
    if (this.seen.has(key)) return true;
    if (this.routes.endpoints.length >= MAX_ROUTES) {
      this.routes.complete = false;
      return false;
    }
    this.seen.add(key);
    const at = { path: this.path, span: this.context.spanBetween(range) };
    this.routes.endpoints.push({ endpoint: { ...endpoint, handlerId: null, at }, draft });
    return true;
  }

  private addMount(
    router: string | null,
    child: RawMount["child"],
    prefix: RawPrefix,
    call: SyntaxNode,
    replaces = false,
    /** Lo que se monta es lo que da una llamada. */
    isResult = false,
    /** Va envuelto en otra cosa. */
    isWrapped = false,
  ): void {
    if (this.routes.mounts.length >= MAX_ROUTES) {
      this.routes.complete = false;
      return;
    }
    const span = this.context.spanOf(call);
    const mount: HintedMount = {
      router,
      child,
      ...prefix,
      passes: false,
      span,
      ...(replaces && { replaces }),
      ...(isResult && { isResult }),
      ...(isWrapped && { isWrapped }),
    };
    this.routes.mounts.push(mount);
  }

  /** Los métodos de `methods=[…]`; `null` si no se saben. */
  private methods(list: SyntaxNode): Method[] | null {
    if (!["list", "tuple", "set"].includes(list.type)) return null;
    const found = new Set<Method>();
    for (const item of list.namedChildren.slice(0, MAX_NODES)) {
      if (item.type === "comment") continue;
      const written = literalValue(this.context.source, item);
      if (written === null) return null;
      const method = VERBS.get(written.toLowerCase());
      if (method) found.add(method);
    }
    return [...found];
  }

  /** Quita los envoltorios de una vista. `isClass`: era `X.as_view(…)`, y `node` es `X`. */
  private unwrapped(written: SyntaxNode): { node: SyntaxNode; isClass: boolean } | null {
    let node: SyntaxNode | null = written;
    for (let wrapper = 0; node && wrapper <= MAX_WRAPPERS; wrapper += 1) {
      if (node.type !== "call") return { node, isClass: false };
      const callee: SyntaxNode | null = node.childForFieldName("function");
      if (callee?.type === "attribute") {
        const attribute = callee.childForFieldName("attribute");
        const object = callee.childForFieldName("object");
        if (attribute && this.text(attribute) === "as_view" && object) {
          return { node: object, isClass: true };
        }
      }
      // Con más de un argumento no se sabe cuál es la vista: no es un envoltorio.
      const { positional } = this.argumentsOf(node);
      node = positional.length === 1 ? (positional[0] ?? null) : null;
    }
    return null;
  }

  /**
   * La función o la clase que atiende, escrita como argumento. `onSelf`: la ruta es de un enrutador
   * de `self`, y `self.x` es el método de la clase.
   */
  private handler(written: SyntaxNode, scope: Scope, onSelf = false): Handler {
    const found = this.unwrapped(written);
    return found && this.named(found.node, scope, found.isClass, onSelf);
  }

  private savedViews(): Map<Scope, Map<string, Made[]>> {
    if (this.views) return this.views;
    this.views = new Map();
    for (const made of this.usage.made) {
      if (!this.unwrapped(made.call)?.isClass) continue;
      let names = this.views.get(made.scope);
      if (!names) {
        names = new Map();
        this.views.set(made.scope, names);
      }
      const list = names.get(made.name);
      if (list) list.push(made);
      else names.set(made.name, [made]);
    }
    for (const names of this.views.values()) {
      for (const list of names.values()) list.sort((a, b) => a.at - b.at);
    }
    return this.views;
  }

  /** `v = V.as_view(…)` y luego `v`: cuenta como la llamada escrita en el sitio. */
  private held(written: SyntaxNode, scope: Scope): Held {
    const itself = { node: written, scope, isDoubtful: false };
    const inner = this.unwrapped(written);
    if (inner?.node.type !== "identifier" || inner.isClass) return itself;
    const name = this.text(inner.node);
    const found = find(scope, name);
    const list = found && this.savedViews().get(found)?.get(name);
    if (!found || !list) return itself;
    // En su ámbito, el último que hay antes; desde dentro de una función, el último de todos.
    let from = 0;
    let to = list.length;
    if (found === scope) {
      while (from < to) {
        const middle = (from + to) >> 1;
        if ((list[middle]?.at ?? 0) < written.startIndex) from = middle + 1;
        else to = middle;
      }
    } else from = list.length;
    const picked = list[from - 1];
    if (!picked) return itself;
    const bound = found.names.get(name);
    const isDoubtful =
      picked.isConditional ||
      !!bound?.isDefinition ||
      (bound?.imports.length ?? 0) > 0 ||
      (bound?.writes ?? 0) > 1;
    return { node: picked.call, scope: picked.scope, isDoubtful };
  }

  private named(node: SyntaxNode, scope: Scope, isClass: boolean, onSelf: boolean): Handler {
    const chain = chainOf(this.context.source, node);
    if (!chain) return null;
    const cls = onSelf ? this.classOf(scope, chain) : null;
    if (cls) {
      const name = chain[1] as string;
      // `self.leer = otro`: puede que no atienda lo que se ha declarado.
      if (cls.attributes.has(name) || name.length > MAX_NAME) return null;
      return { name, receiver: { kind: "self" } };
    }
    const { kind } = meaningOf(scope, chain[0] as string);
    // Lo local de una función no se busca fuera, ni un import que arriba es otra cosa.
    if (kind === "local" || kind === "unsafe") return null;
    const name = chain.pop() as string;
    const owner = chain.join(".");
    if (name.length > MAX_NAME || owner.length > MAX_NAME) return null;
    const receiver =
      owner === "" ? { kind: "none" as const } : { kind: "name" as const, name: owner };
    return { name, receiver, ...(isClass && { isClass }) };
  }

  /** ¿Puede ser una vista de una clase? Una función escrita en el archivo, no. */
  private mayBeView(held: Held | null | undefined, handler: NonNullable<Handler>): boolean {
    if (!held || handler.receiver.kind === "self") return false;
    const node = this.unwrapped(held.node)?.node;
    if (node?.type !== "identifier") return true;
    let name = this.text(node);
    let scope = find(held.scope, name);
    // `home = index`: con un solo valor, es lo que sea el otro nombre.
    for (let hops = 0; scope && hops < MAX_HOPS; hops += 1) {
      const bound = scope.names.get(name);
      if (!bound || bound.imports.length > 0) return true;
      if (bound.writes === 0) return !bound.isDefinition;
      const alias = bound.writes === 1 ? this.aliasOf(scope, name) : undefined;
      if (bound.isDefinition || !alias || alias.isConditional) return true;
      name = alias.of;
      scope = find(alias.from, name);
    }
    return true;
  }

  private aliasOf(scope: Scope, name: string): Usage["aliases"][number] | undefined {
    if (!this.aliased) {
      this.aliased = new Map();
      for (const alias of this.usage.aliases) {
        let names = this.aliased.get(alias.scope);
        if (!names) {
          names = new Map();
          this.aliased.set(alias.scope, names);
        }
        names.set(alias.name, alias);
      }
    }
    return this.aliased.get(scope)?.get(name);
  }

  /**
   * `def register(app)`: lo que se declare en un parámetro de una función. El primero de una de primer
   * nivel lleva el nombre de la función, que es por donde se llega a él; los demás no se siguen, y de
   * ellos solo queda el aviso.
   */
  private received(scope: Scope, node: SyntaxNode | null, method: string): Referred | null {
    if (node?.type !== "identifier" || scope.kind !== "function") return null;
    const name = this.text(node);
    const bound = scope.names.get(name);
    const at = this.usage.params.get(scope)?.indexOf(name) ?? -1;
    if (at < 0 || name === scope.self) return null;
    if (!bound || bound.writes > 0 || bound.annotation !== undefined) return null;
    // Sin importar un marco, solo lo que tiene la forma de una ruta.
    if (!this.importsWeb() && !ROUTING.has(method)) return null;
    // La función ya da su nombre a un enrutador suyo.
    const isReached = scope.parent === this.module && at === 0 && !this.routers.has(scope.fn);
    const router = isReached ? scope.fn : `${scope.fn}/${name}`;
    const found = { framework: null, router, isRoot: false, isDoubtful: false, isReceived: true };
    return this.importsWeb() ? found : { ...found, isBare: true };
  }

  /** `register(app)`: lo que `register` declare en lo que recibe puede quedar en `app`. */
  handOver(): void {
    const seen = new Set<string>();
    for (const { node, scope } of this.usage.handed) {
      // Llenar la lista con estas no quita ninguna ruta: no se avisa.
      if (this.routes.mounts.length >= MAX_ROUTES) return;
      const callee = node.childForFieldName("function");
      const chain = callee && chainOf(this.context.source, callee);
      const [argument] = this.argumentsOf(node).positional;
      if (!chain || !argument) continue;
      const [root = ""] = chain;
      const meaning = meaningOf(scope, root);
      const isOwn = meaning.kind === "module" && meaning.bound.isDefinition;
      if (!isOwn && meaning.kind !== "import") continue;
      const target = this.target(scope, argument);
      if (!target) continue;
      // De algo que no se sabe qué es, solo lo importado puede ser la aplicación.
      if (
        target.framework === null &&
        !this.isImported(scope, target.router.split(".", 1)[0] ?? "")
      ) {
        continue;
      }
      const name = chain.join(".");
      const key = `${target.router} ${name}`;
      if (name.length > MAX_NAME || seen.has(key)) continue;
      seen.add(key);
      const mount: HintedMount = {
        router: target.router,
        child: { kind: "name", name },
        prefix: "/",
        prefixFrom: null,
        isExact: false,
        passes: true,
        span: this.context.spanOf(node),
        isHanded: true,
      };
      this.routes.mounts.push(mount);
    }
  }

  /** `@app.get("/x")`, `@app.route(…)`, `app.add_url_rule(…)` y `app.add_api_route(…)`. */
  private route(
    site: CallSite,
    verb: string,
    name: SyntaxNode,
    target: Referred,
    onSelf: boolean,
  ): void {
    const { node, scope, decorates, applied } = site;
    const { positional, named, hasSplat } = this.argumentsOf(node);
    const isRule = verb === "add_url_rule";
    const written = positional[0] ?? named.get("path") ?? named.get("rule");
    if (!written) return;
    const isAdded = ADDING.has(verb);
    const added = isAdded ? (positional[1] ?? named.get("endpoint")) : undefined;
    // Sin la función, el código está a medias: no hay ruta.
    if (isAdded && !added) return;
    const chunks = this.chunks(written, scope);
    const [first] = chunks;
    // Sin saber de qué es, hace falta que parezca una ruta: `@patch.object("x")` no lo es.
    if (target.framework === null && first && !(first.fixed && first.text.startsWith("/"))) return;
    const { path, rawPath, isExact } = fullPath(chunks);
    let methods: (Method | "ANY")[] | null;
    const single = WEBSOCKET.has(verb) ? "WEBSOCKET" : VERBS.get(verb);
    if (single) methods = [single];
    else {
      const list = named.get("methods");
      // En `add_api_route`, `None` es no decirlos.
      const isUnsaid = !list || (isAdded && list.type === "none");
      methods = isUnsaid ? ["GET"] : this.methods(list);
    }
    const argument = isRule ? (named.get("view_func") ?? positional[2]) : added;
    const view = applied ?? argument;
    const held = view && this.held(view, scope);
    const handler = held ? this.handler(held.node, held.scope, onSelf) : null;
    // `**opciones` puede traer los métodos que no se han escrito.
    const isOpen = hasSplat && !single && !named.has("methods");
    // Una clase dada sin `methods` atiende los verbos que tenga.
    const byClass = isRule && handler?.isClass === true && !named.has("methods");
    if (byClass) methods = ["ANY"];
    // En `add_url_rule` sin `methods`, lo que se pasa puede ser una vista guardada de una clase: sus
    // verbos los dice ella.
    const isBlind =
      isRule && !byClass && !named.has("methods") && !!handler && this.mayBeView(held, handler);
    const isDoubtful = target.isDoubtful || held?.isDoubtful === true;
    const isSure = isExact && methods !== null && !isOpen && !isDoubtful;
    // De un objeto de otro archivo se sabrá al enlazar: esto solo lo declara FastAPI.
    const isFastapi = isAdded || WEBSOCKET.has(verb);
    for (const method of methods ?? ["ANY" as const]) {
      const endpoint = {
        method,
        path,
        rawPath,
        framework: target.framework,
        confidence: isSure ? ("exact" as const) : ("inferred" as const),
        router: target.router,
        handler,
        ...((byClass || isBlind) && { methodsFromHandler: true }),
        ...(target.isReceived && { isReceived: true }),
        ...(target.isBare && { isBare: true }),
        ...(isFastapi && target.framework === null && { requiredFramework: "fastapi" }),
      };
      const draft = isRule || isAdded || applied ? null : (decorates?.draft ?? null);
      if (!this.addEndpoint(endpoint, this.rangeOf(node, name), draft)) return;
    }
  }

  /** Lo que se monta: un enrutador de aquí, o uno o una función de otro archivo. */
  private child(
    node: SyntaxNode,
    scope: Scope,
  ): { child: RawMount["child"]; isDoubtful: boolean; isResult?: boolean } | null {
    const call = node.type === "call" ? node.childForFieldName("function") : null;
    const chain = chainOf(this.context.source, call ?? node);
    if (!chain) return null;
    const [root = ""] = chain;
    const found = find(scope, root);
    if (!call && chain.length === 1 && found) {
      const known = this.declaredAt(scope, found, root, node.startIndex);
      if (known) {
        // `for router in routers:`: ahí ya no es el de arriba.
        const written = found === scope ? (found.names.get(root)?.written ?? []) : [];
        const last = Math.max(-1, ...written.filter((at) => at < node.startIndex));
        const positions = this.declared.get(found)?.get(root)?.positions;
        if (last >= 0 && !positions?.has(last)) return null;
        return { child: { kind: "name", name: known.router }, isDoubtful: known.isDoubtful };
      }
    }
    const { kind } = meaningOf(scope, root);
    const name = chain.join(".");
    if (kind === "local" || kind === "unsafe" || name.length > MAX_NAME) return null;
    // Una clase de un paquete, como `StaticFiles`, no es de nadie.
    if (fullName(scope, chain)?.startsWith("fastapi.")) return null;
    return { child: { kind: "name", name }, isDoubtful: false, isResult: call !== null };
  }

  /** `x.wsgi_app` es `x`. */
  private application(node: SyntaxNode): SyntaxNode {
    const attribute = node.type === "attribute" ? node.childForFieldName("attribute") : null;
    const object = attribute && node.childForFieldName("object");
    return object && this.text(attribute as SyntaxNode) === "wsgi_app" ? object : node;
  }

  /** Lo que se le da a la llamada que se monta, o a las que lleva dentro. */
  private wrapped(written: SyntaxNode, scope: Scope) {
    const found: { child: RawMount["child"]; isDoubtful: boolean }[] = [];
    const pending = [{ node: written, depth: 0 }];
    let looked = 0;
    for (let item = pending.pop(); item; item = pending.pop()) {
      const { node, depth } = item;
      if (node.type !== "call") continue;
      const { positional, named } = this.argumentsOf(node);
      for (const argument of [...positional, ...named.values()]) {
        looked += 1;
        if (looked > MAX_NODES) return found;
        const value = this.application(argument);
        if (!["identifier", "attribute", "call"].includes(value.type)) continue;
        const child = this.child(value, scope);
        if (child) found.push(child);
        if (depth < MAX_WRAPPERS) pending.push({ node: value, depth: depth + 1 });
      }
    }
    return found;
  }

  /** En `w = Envoltorio(sub)`, al montar `w` se monta lo que esa llamada lleva. */
  private calledAs(node: SyntaxNode, scope: Scope): SyntaxNode {
    if (node.type !== "identifier") return node;
    const name = this.text(node);
    const found = find(scope, name);
    if (!found || this.declaredAt(scope, found, name, node.startIndex)) return node;
    if (!this.wrappers) {
      this.wrappers = new Map();
      for (const made of this.usage.made) {
        const names = this.wrappers.get(made.scope) ?? new Map<string, SyntaxNode>();
        this.wrappers.set(made.scope, names.set(made.name, made.call));
      }
    }
    return this.wrappers.get(found)?.get(name) ?? node;
  }

  /** `DispatcherMiddleware(app, {"/x": otra})`. `false` si la llamada no es esa. */
  private dispatch({ node, scope }: CallSite, callee: SyntaxNode | null): boolean {
    const full = this.fullName(scope, callee);
    if (full === null || !DISPATCHERS.has(full)) return false;
    const { positional, named } = this.argumentsOf(node);
    let mounts = positional[1] ?? named.get("mounts");
    if (mounts?.type === "identifier") mounts = this.values.get(this.text(mounts)) ?? mounts;
    if (mounts?.type !== "dictionary") return true;
    for (const pair of mounts.namedChildren.slice(0, MAX_NODES)) {
      const key = pair.childForFieldName("key");
      const value = pair.childForFieldName("value");
      if (!key || !value) continue;
      const prefix = this.prefix(key, scope);
      const child = this.child(this.application(value), scope);
      if (child) {
        const isExact = prefix.isExact && !child.isDoubtful;
        this.addMount(null, child.child, { ...prefix, isExact }, node, false, child.isResult);
      }
      for (const inner of this.wrapped(value, scope)) {
        const written = { ...prefix, isExact: false };
        this.addMount(null, inner.child, written, node, false, false, true);
      }
    }
    return true;
  }

  private mount(site: CallSite, method: string, target: Referred): void {
    const { node, scope } = site;
    const { positional, named, hasSplat } = this.argumentsOf(node);
    if (method === "mount") {
      const [written, app] = positional;
      const path = written ?? named.get("path");
      const mounted = app ?? named.get("app");
      if (!path || !mounted || target.framework === "flask") return;
      const prefix = this.prefix(path, scope);
      // `session.mount("https://", …)` no es de ningún marco.
      if (target.framework === null && literalValue(this.context.source, path)?.[0] !== "/") return;
      const child = this.child(mounted, scope);
      if (child) {
        const isExact = prefix.isExact && !target.isDoubtful && !child.isDoubtful;
        const written = { ...prefix, isExact };
        this.addMount(target.router, child.child, written, node, false, child.isResult);
      }
      // `WSGIMiddleware(app)`: lo envuelto queda ahí, sin saber qué hace con ello quien lo envuelve.
      for (const inner of this.wrapped(this.calledAs(mounted, scope), scope)) {
        // Montarse en sí mismo dejaría sus propias rutas sin saber dónde quedan.
        if (inner.child.kind === "name" && inner.child.name === target.router) continue;
        const written = { ...prefix, isExact: false };
        this.addMount(target.router, inner.child, written, node, false, false, true);
      }
      return;
    }
    const isBlueprint = method === "register_blueprint";
    const written = positional[0] ?? named.get(isBlueprint ? "blueprint" : "router");
    const child = written && this.child(written, scope);
    if (!child) return;
    const argument = named.get(isBlueprint ? "url_prefix" : "prefix");
    const replaces = isBlueprint && argument !== undefined && argument.type !== "none";
    const prefix = this.prefix(argument, scope);
    const isOpen = hasSplat && !argument;
    const isExact = prefix.isExact && !isOpen && !target.isDoubtful && !child.isDoubtful;
    const found = { ...prefix, isExact };
    this.addMount(target.router, child.child, found, node, replaces, child.isResult);
  }

  calls(): void {
    for (const site of this.usage.calls) {
      const { node, scope, decorates } = site;
      const callee = node.childForFieldName("function");
      if (decorates) this.decorator(site, callee);
      if (this.dispatch(site, callee)) continue;
      if (callee?.type !== "attribute") continue;
      const attribute = callee.childForFieldName("attribute");
      if (!attribute) continue;
      const object = callee.childForFieldName("object");
      // El de `self` solo declara rutas: dónde se monta el de cada objeto no se sigue.
      const saved = this.savedTarget(scope, object);
      const known = saved ?? this.target(scope, object);
      const method = this.text(attribute);
      const target = known ?? this.received(scope, object, method);
      if (!target) continue;
      const { framework } = target;
      const isRoute =
        (decorates !== null || site.applied !== undefined) &&
        (VERBS.has(method) ||
          (method === "websocket" && framework !== "flask") ||
          (method === "route" && framework !== "fastapi") ||
          (method === "api_route" && framework !== "flask"));
      if (
        isRoute ||
        (method === "add_url_rule" && framework !== "fastapi") ||
        (ADDING.has(method) && framework !== "flask")
      ) {
        this.route(site, method, attribute, target, saved !== null);
      } else if (
        known &&
        !saved &&
        (method === "mount" ||
          (method === "include_router" && framework !== "flask") ||
          (method === "register_blueprint" && framework !== "fastapi"))
      ) {
        this.mount(site, method, target);
      }
    }
  }

  // -----------------------------------------------------------------------------------------------
  // Django

  /** `@require_http_methods([…])` y `@api_view([…])`. */
  private decorator({ node, scope, decorates }: CallSite, callee: SyntaxNode | null): void {
    const full = this.fullName(scope, callee);
    if (!decorates?.draft || full === null || !LISTED_DECORATORS.has(full)) return;
    const { positional, named, hasSplat } = this.argumentsOf(node);
    const list =
      positional[0] ?? named.get("request_method_list") ?? named.get("http_method_names");
    const methods = list ? this.methods(list) : hasSplat ? null : ["GET" as const];
    const { draft } = decorates;
    // Una lista que no se lee: puede ser cualquiera.
    if (!methods) this.routes.verbs.push({ draft, methods: [], isUnknown: true });
    else if (methods.length > 0) this.routes.verbs.push({ draft, methods });
  }

  /** `@require_GET` y los métodos de las vistas que son clases. */
  verbs(): void {
    for (const { draft, scope, chain } of this.usage.decorators) {
      const full = fullName(scope, chain);
      const methods = full === null ? undefined : SAFE_DECORATORS.get(full);
      if (methods) this.routes.verbs.push({ draft, methods: [...methods] });
    }
    const classes = new Map<Draft, Set<Method>>();
    for (const draft of this.context.drafts) {
      const { parent } = draft;
      if (draft.kind !== "method" || parent?.kind !== "class") continue;
      const method = VERBS.get(draft.name);
      if (!method) continue;
      let methods = classes.get(parent);
      if (!methods) {
        methods = new Set();
        classes.set(parent, methods);
      }
      methods.add(method);
    }
    this.viewMethods();
    for (const [draft, methods] of classes) {
      this.routes.verbs.push({ draft, methods: [...methods] });
    }
  }

  /**
   * El `methods = […]` de una clase manda sobre los nombres de sus métodos, pero solo si es una
   * vista de Flask: Django no lo mira. Eso lo dice la ruta, que puede estar en otro archivo, así que
   * se apunta aparte, para ese marco.
   */
  private viewMethods(): void {
    const written = new Map<Draft, Usage["viewMethods"]>();
    for (const each of this.usage.viewMethods) {
      // `methods = None` es como no escribirlo.
      if (each.value?.type === "none") continue;
      const known = written.get(each.draft);
      if (known) known.push(each);
      else written.set(each.draft, [each]);
    }
    for (const [draft, list] of written) {
      const value = list.at(-1)?.value;
      const isDoubtful = list.some((each) => each.isDoubtful);
      const methods = !isDoubtful && value ? this.methods(value) : null;
      const onlyFor = "flask";
      // Una lista sin ningún verbo es de otra cosa.
      if (!methods) this.routes.verbs.push({ draft, methods: [], isUnknown: true, onlyFor });
      else if (methods.length > 0) this.routes.verbs.push({ draft, methods, onlyFor });
    }
  }

  /** Las listas `urlpatterns` del módulo, y las que se meten en ellas. */
  django(): void {
    const pending: Listed[] = [];
    // Al revés: la pila las saca en el orden en que están.
    for (let at = this.usage.urlpatterns.length - 1; at >= 0; at -= 1) {
      const node = this.usage.urlpatterns[at] as SyntaxNode;
      pending.push({ node, router: "urlpatterns", isInexact: false });
    }
    const lists = new Set<string>();
    let looked = 0;
    for (let item = pending.pop(); item; item = pending.pop()) {
      const { node } = item;
      looked += 1;
      if (looked > MAX_TRIES) {
        this.routes.complete = false;
        return;
      }
      if (
        node.type === "list" ||
        node.type === "tuple" ||
        node.type === "parenthesized_expression"
      ) {
        const items = namedChildren(node);
        for (let at = items.length - 1; at >= 0; at -= 1) {
          pending.push({ ...item, node: items[at] as SyntaxNode });
        }
      } else if (node.type === "binary_operator") {
        for (const side of namedChildren(node).reverse()) pending.push({ ...item, node: side });
      } else if (node.type === "call") {
        this.urlPattern(item, pending, lists);
      }
    }
  }

  private urlPattern(item: Listed, pending: Listed[], lists: Set<string>): void {
    const { node, router, isInexact } = item;
    const callee = node.childForFieldName("function");
    const full = this.fullName(this.module, callee);
    const kind = full === null ? undefined : DJANGO.get(full);
    if (kind !== "path" && kind !== "regex") {
      // `i18n_patterns(…)` y lo que envuelva una lista: se leen sus rutas, sin darlas por buenas.
      if (kind !== undefined) return;
      for (const written of this.argumentsOf(node).positional.reverse()) {
        pending.push({ node: written, router, isInexact: true });
      }
      return;
    }
    if (!callee) return;
    const { positional, named } = this.argumentsOf(node);
    const written = positional[0] ?? named.get("route");
    const view = positional[1] ?? named.get("view");
    if (!written || !view) return;
    const name = callee.childForFieldName("attribute") ?? callee;
    const value = kind === "path" ? this.value(written, this.module) : this.regex(written);
    const isExact = value.isExact && !isInexact;
    this.addRouter({ name: router, framework: "django", isRoot: false });
    const declared = this.routers.get(router);

    const viewCallee = view.type === "call" ? view.childForFieldName("function") : null;
    const viewName = this.fullName(this.module, viewCallee);
    if (viewName !== null && DJANGO.get(viewName) === "include") {
      // Quien incluye otras es el conjunto de rutas del proyecto.
      if (declared && router === "urlpatterns") declared.isRoot = true;
      const child = this.included(view, pending, lists);
      const prefix = { prefix: value.path, prefixFrom: null, isExact };
      if (child) this.addMount(router, child, prefix, node);
      return;
    }
    const chain = chainOf(this.context.source, view);
    if (chain?.at(-1) === "urls" && chain.length > 1) {
      const isAdmin = fullName(this.module, chain);
      if (declared && isAdmin !== null && DJANGO.get(isAdmin) === "admin") declared.isRoot = true;
      return;
    }
    const held = this.held(view, this.module);
    this.addEndpoint(
      {
        method: "ANY",
        path: value.path,
        rawPath: value.rawPath,
        framework: "django",
        confidence: isExact && !held.isDoubtful ? "exact" : "inferred",
        router,
        handler: this.handler(held.node, held.scope),
        methodsFromHandler: true,
      },
      this.rangeOf(node, name),
      null,
    );
  }

  private regex(written: SyntaxNode): PathValue {
    const pattern = literalValue(this.context.source, written);
    if (pattern === null || pattern.length > MAX_NAME) return this.value(written, this.module);
    const translated = translate(pattern);
    if (translated !== null) {
      return { ...pathOf([{ text: translated, fixed: true }]), rawPath: pattern };
    }
    const kept = pattern.replace(/^\^\/?|\$$/g, "");
    return { ...pathOf([{ text: kept, fixed: false }]), rawPath: pattern };
  }

  /** Lo que hay dentro de `include(…)`. */
  private included(
    call: SyntaxNode,
    pending: Listed[],
    lists: Set<string>,
  ): RawMount["child"] | null {
    let [written] = this.argumentsOf(call).positional;
    // `(patrones, "nombre")`.
    if (written?.type === "tuple") written = firstChildOf(written) ?? undefined;
    if (!written) return null;
    const specifier = literalValue(this.context.source, written);
    if (specifier !== null) {
      if (specifier.length > MAX_NAME) return null;
      return { kind: "module", specifier, member: "urlpatterns" };
    }
    if (written.type === "list") {
      const router = `urlpatterns/${written.startIndex}`;
      pending.push({ node: written, router, isInexact: false });
      return { kind: "name", name: router };
    }
    const chain = chainOf(this.context.source, written);
    if (!chain) return null;
    const [root = ""] = chain;
    const name = chain.join(".");
    if (fullName(this.module, chain) !== null || this.isImported(this.module, root)) {
      return name.length > MAX_NAME ? null : { kind: "name", name: `${name}.urlpatterns` };
    }
    const value = this.values.get(name);
    if (chain.length !== 1 || value?.type !== "list") return null;
    const router = `urlpatterns/${name}`;
    if (!lists.has(name)) {
      lists.add(name);
      pending.push({ node: value, router, isInexact: false });
    }
    return { kind: "name", name: router };
  }

  constants(): void {
    for (const [name, value] of this.values) {
      if (!value || name.length > MAX_NAME) continue;
      if (
        value.type !== "string" &&
        value.type !== "binary_operator" &&
        value.type !== "concatenated_string"
      ) {
        continue;
      }
      if (this.routes.constants.length >= MAX_ROUTES) return;
      const chunks = this.chunks(value, moduleOf(this.module));
      if (!chunks[0]?.text.startsWith("/") || !chunks.every(({ fixed }) => fixed)) continue;
      this.routes.constants.push({ name, value: fullPath(chunks).path });
    }
  }
}

/** ¿Se le puede llamar desde fuera? Las de primer nivel y los métodos de sus clases. */
function isCallableScope({ kind, parent, fn }: Scope): boolean {
  const isMethod = parent?.kind === "class" && parent.parent?.kind === "module";
  return kind === "function" && fn !== "" && (parent?.kind === "module" || isMethod);
}

/** Lo que se asigna en el propio módulo a cada nombre; `null` si se le asigna más de una vez. */
function assigned(context: Context, root: SyntaxNode): Map<string, SyntaxNode | null> {
  const found = new Map<string, SyntaxNode | null>();
  for (const statement of root.namedChildren) {
    if (statement.type !== "expression_statement") continue;
    const node = firstChildOf(statement);
    if (node?.type !== "assignment" && node?.type !== "augmented_assignment") continue;
    const left = node.childForFieldName("left");
    if (left?.type !== "identifier") continue;
    const name = context.text(left);
    const value = node.type === "assignment" ? node.childForFieldName("right") : null;
    found.set(name, found.has(name) ? null : value);
  }
  return found;
}

export function readRoutes(
  context: Context,
  usage: Usage,
  path: FilePath,
  root: SyntaxNode,
): Routes {
  const builder = new Builder(context, usage, path, root);
  builder.declareRouters();
  builder.calls();
  builder.handOver();
  builder.django();
  builder.verbs();
  builder.constants();
  builder.cuts();
  const { routes } = builder;
  routes.endpoints.sort((a, b) => a.endpoint.at.span.startOffset - b.endpoint.at.span.startOffset);
  return routes;
}
