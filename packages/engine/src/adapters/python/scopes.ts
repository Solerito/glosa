// Los ámbitos de un archivo y qué se sabe de cada nombre: si es local, de dónde viene y de qué tipo
// dice el código que es. Un nombre vale en todo su ámbito, así que se pregunta al acabar.
import type { SyntaxNode } from "../shared/source";
import { NONE, type TypeName } from "./annotations";
import type { Draft } from "./context";

/** Funciones, lambdas y comprensiones unas dentro de otras: cada nombre se busca subiendo por ellas. */
export const MAX_SCOPES = 64;
/** Un nombre más largo no se apunta: repetido millones de veces llenaría la memoria. */
export const MAX_NAME = 500;

/** Un nombre traído por un import. */
export interface Source {
  specifier: string;
  imported: string;
  local: string;
  submodule?: string;
  /** Otra cosa del módulo se llama igual y manda: nadie lo busca por este nombre. */
  isHidden: boolean;
  start: number;
}

export interface Bound {
  imports: Source[];
  /** Una `def` o una `class`. */
  isDefinition: boolean;
  /** Se le da un valor: asignación, parámetro, `for`, `with`… */
  isAssigned: boolean;
  /** La anotación; `undefined` si no la lleva. */
  annotation: TypeName | undefined;
  /** Desde dónde se lee lo anotado. */
  annotatedIn: readonly Scope[];
  /** Los tipos de lo que se le asigna, sin contar `None`, con dónde se escribe cada uno. */
  types: WrittenType[];
  /** Se le asigna algo de lo que no se sabe el tipo. */
  unknown: boolean;
  /** `self.x = repo`: vale lo que se sepa de `repo` en ese ámbito. */
  aliases: { name: string; scope: Scope }[];
  /** Cuántas veces se le da un valor; los parámetros no cuentan. */
  writes: number;
  /** Dónde se le da uno que no es `None` ni el de repuesto de un `except`: solo las primeras. */
  written: number[];
  /** La última posición en la que algo cambia lo que era: una definición o un valor. */
  changedAt: number;
  /** Si alguno de sus imports está escondido, una vez preguntado. */
  isHidden: boolean | undefined;
}

export interface WrittenType {
  name: string;
  scope: Scope;
}

/** Con más sitios que dan un tipo, no se sabe cuál es. */
const MAX_TYPES = 16;
/** Escrituras de un nombre cuya posición se recuerda. */
export const MAX_WRITTEN = 32;

export interface ClassInfo {
  draft: Draft;
  body: Scope | null;
  /** Lo que se asigna a `self.x`. */
  attributes: Map<string, Bound>;
  /** El tipo de cada uno, una vez preguntado: se pide en cada llamada. */
  types: Map<string, TypeName>;
}

/** De una clase que no es un símbolo, como las de dentro de una función. */
export interface LocalClass {
  name: string;
  /** La primera base, si es un nombre. */
  base: string[] | null;
  /** Donde está escrita: desde ahí se lee la base. */
  outer: Scope;
  /** Su cuerpo: lo que declara. */
  body: Scope;
  /** Lo que se asigna a `self.x`. */
  assigned: Set<string>;
}

export interface Scope {
  kind: "module" | "class" | "function" | "comprehension";
  parent: Scope | null;
  depth: number;
  names: Map<string, Bound>;
  /** Los que declara `global` o `nonlocal`: no son suyos. */
  globals: Set<string>;
  outer: Set<string>;
  /** El primer parámetro de un método. */
  self: string | null;
  /** En el cuerpo de una clase local y en sus métodos, con el primer parámetro de cada uno. */
  local: { cls: LocalClass; self: string | null } | null;
  /** La clase de ese método, o la de este cuerpo, si es un símbolo. */
  cls: ClassInfo | null;
  /** La función de primer nivel que lo contiene; `""`, ninguna. */
  fn: string;
  /** Solo en el del módulo: los nombres que solo se importan dentro de algo. */
  onlyNested: ReadonlySet<string>;
  /** Solo en el del módulo: lo que se importa entero, como `a.b` en `import a.b`. */
  whole: ReadonlySet<string>;
}

const NOTHING: ReadonlySet<string> = new Set();

export function createScope(
  kind: Scope["kind"],
  parent: Scope | null,
  cls: ClassInfo | null = null,
  fn = parent?.fn ?? "",
): Scope {
  return {
    kind,
    parent,
    depth: parent ? parent.depth + 1 : 0,
    names: new Map(),
    globals: new Set(),
    outer: new Set(),
    self: null,
    local: null,
    cls,
    fn,
    onlyNested: NOTHING,
    whole: NOTHING,
  };
}

export const createBound = (): Bound => ({
  imports: [],
  isDefinition: false,
  isAssigned: false,
  annotation: undefined,
  annotatedIn: [],
  types: [],
  unknown: false,
  aliases: [],
  writes: 0,
  written: [],
  changedAt: -1,
  isHidden: undefined,
});

export function boundIn(names: Map<string, Bound>, name: string): Bound {
  let found = names.get(name);
  if (!found) {
    found = createBound();
    if (name.length <= MAX_NAME) names.set(name, found);
  }
  return found;
}

export interface Write {
  /** De qué es el valor; `null` si no se sabe. */
  type: TypeName;
  /** Dónde se escribe. */
  scope: Scope;
  at: number;
  /** En un `except`, o en lo que solo corre si no se están comprobando los tipos. */
  isFallback: boolean;
  /** Con `global` o `nonlocal`: puede correr en cualquier momento. */
  isOuter: boolean;
}

export function assign(bound: Bound, { type, scope, at, isFallback, isOuter }: Write): void {
  bound.isAssigned = true;
  bound.writes += 1;
  if (type !== NONE) {
    if (bound.written.length < MAX_WRITTEN) bound.written.push(at);
    if (!isFallback) {
      bound.changedAt = Math.max(bound.changedAt, isOuter ? Number.MAX_SAFE_INTEGER : at);
    }
  }
  if (type === null) bound.unknown = true;
  else if (type !== NONE && !bound.types.some((it) => it.name === type && it.scope === scope)) {
    if (bound.types.length < MAX_TYPES) bound.types.push({ name: type, scope });
    else bound.unknown = true;
  }
}

export function moduleOf(scope: Scope): Scope {
  let at = scope;
  while (at.parent) at = at.parent;
  return at;
}

/** El ámbito donde acaba lo que se asigna desde `scope`. */
export function targetOf(scope: Scope, name: string): Scope {
  if (scope.globals.has(name)) return moduleOf(scope);
  if (!scope.outer.has(name)) return scope;
  for (let at = scope.parent; at; at = at.parent) {
    if (at.kind === "function" && at.names.has(name)) return at;
  }
  return moduleOf(scope);
}

/**
 * El ámbito que declara un nombre visto desde `scope`; `null` si es un global. Desde dentro de una
 * función no se ve el cuerpo de la clase.
 */
export function find(scope: Scope, name: string): Scope | null {
  for (let at: Scope | null = scope; at; at = at.parent) {
    if (at.globals.has(name)) {
      const module = moduleOf(at);
      return module.names.has(name) ? module : null;
    }
    if ((at.kind !== "class" || at === scope) && !at.outer.has(name) && at.names.has(name)) {
      return at;
    }
  }
  return null;
}

/** Solo lo trae un import: es del enlazador, esté donde esté. */
export const isImportOnly = (bound: Bound): boolean =>
  bound.imports.length > 0 && !bound.isDefinition && !bound.isAssigned;

/**
 * Qué es un nombre visto desde un sitio. Llamadas, tipos, bases, constantes de ruta, enrutadores y
 * decoradores preguntan lo mismo antes de darlo por bueno.
 */
export type Meaning =
  /** No es del archivo: un integrado, o de lo que se importa entero con `*`. */
  | { kind: "global" }
  /** Declarado o asignado en el módulo. */
  | { kind: "module"; bound: Bound }
  /** Solo lo trae un import, y nada lo cambia. */
  | { kind: "import"; source: Source; scope: Scope }
  /** De una función o del cuerpo de una clase. */
  | { kind: "local"; bound: Bound; scope: Scope }
  /** Algo lo tapa: no se sabe de quién es. */
  | { kind: "unsafe" };

export function meaningOf(scope: Scope, name: string): Meaning {
  const found = find(scope, name);
  // Importado solo dentro de otra función: aquí es un global, y el enlazador lo confundiría.
  if (!found) {
    return moduleOf(scope).onlyNested.has(name) ? { kind: "unsafe" } : { kind: "global" };
  }
  const bound = found.names.get(name) as Bound;
  if (isImportOnly(bound)) {
    const [source] = bound.imports;
    // Puede haber miles con el mismo nombre. Solo se pregunta después de `hideClashes`.
    bound.isHidden ??= bound.imports.some(({ isHidden }) => isHidden);
    if (!source || bound.isHidden) return { kind: "unsafe" };
    return { kind: "import", source, scope: found };
  }
  return found.kind === "module"
    ? { kind: "module", bound }
    : { kind: "local", bound, scope: found };
}

/** El nombre completo de `a.b.c` si su principio es un import; `null` si no. */
export function fullName(scope: Scope, chain: readonly string[]): string | null {
  const [root = "", ...rest] = chain;
  const meaning = meaningOf(scope, root);
  if (meaning.kind === "global") {
    // `import a.b` sin alias no deja `a` apuntado.
    // `a`, `a.b`…: alguno de ellos se importa entero. Las cadenas son cortas.
    const { whole } = moduleOf(scope);
    const has = chain.some((_, at) => whole.has(chain.slice(0, at + 1).join(".")));
    return has ? chain.join(".") : null;
  }
  if (meaning.kind !== "import" || meaning.source.specifier.startsWith(".")) return null;
  const { specifier, imported } = meaning.source;
  const own = imported === "*" ? specifier : `${specifier}.${imported}`;
  return rest.length === 0 ? own : `${own}.${rest.join(".")}`;
}

/** ¿Es el nombre de un tipo otra cosa allí, como una clase local o un parámetro? */
export function isShadowed(type: string, scope: Scope): boolean {
  const dot = type.indexOf(".");
  const { kind } = meaningOf(scope, dot < 0 ? type : type.slice(0, dot));
  return kind === "local" || kind === "unsafe";
}

/** El de una anotación, si allí donde se lee es lo que parece. */
function annotated({ annotation, annotatedIn }: Bound): TypeName {
  if (annotation === undefined || annotation === null || annotation === NONE) return null;
  return annotatedIn.some((scope) => isShadowed(annotation, scope)) ? null : annotation;
}

/** El único de lo que se asigna, si lo es en cada sitio donde se escribe. */
function onlyType(written: readonly WrittenType[]): TypeName {
  const [first] = written;
  if (!first) return null;
  const isSame = written.every(
    ({ name, scope }) => name === first.name && !isShadowed(name, scope),
  );
  return isSame ? first.name : null;
}

export const typeOfName = (scope: Scope, name: string): TypeName => {
  const bound = scope.names.get(name);
  if (!bound) return null;
  if (bound.annotation !== undefined) return annotated(bound);
  const isOpen = bound.unknown || bound.isDefinition || bound.imports.length > 0;
  return isOpen ? null : onlyType(bound.types);
};

/** El de `self.x`: lo anotado en el cuerpo o en `__init__`, o lo único que se le asigna. */
export function typeOfAttribute(cls: ClassInfo, name: string): TypeName {
  let type = cls.types.get(name);
  if (type === undefined) {
    type = attributeType(cls, name);
    cls.types.set(name, type);
  }
  return type;
}

function attributeType(cls: ClassInfo, name: string): TypeName {
  const bounds = [cls.body?.names.get(name), cls.attributes.get(name)].filter((it) => !!it);
  const marked = bounds.find(({ annotation }) => annotation !== undefined);
  if (marked) return annotated(marked);
  const found: WrittenType[] = [];
  for (const bound of bounds) {
    if (bound.unknown || bound.isDefinition) return null;
    for (const type of bound.types) found.push(type);
    for (const { name, scope } of bound.aliases) {
      const at = find(scope, name);
      const type = at && typeOfName(at, name);
      if (!at || type === null) return null;
      // Ya se ha mirado en su sitio.
      found.push({ name: type, scope: moduleOf(scope) });
    }
  }
  return onlyType(found);
}

/** Los nombres sueltos que hay a la izquierda de un `=`, un `for` o un `as`. */
export function targetsIn(node: SyntaxNode): { names: SyntaxNode[]; attributes: SyntaxNode[] } {
  const names: SyntaxNode[] = [];
  const attributes: SyntaxNode[] = [];
  const pending = [node];
  for (let at = pending.pop(); at; at = pending.pop()) {
    if (at.type === "identifier") names.push(at);
    else if (at.type === "attribute") attributes.push(at);
    else if (at.type !== "subscript") {
      for (const child of at.namedChildren) pending.push(child);
    }
  }
  return { names, attributes };
}
