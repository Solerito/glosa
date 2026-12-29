// De lo apuntado en el recorrido a lo que sale del adaptador: los imports y, de cada llamada y cada
// base, a quién se le pide. Lo local de una función no se busca fuera (R7 de la 1.4).
import type { ModuleId, SymbolId } from "../../model/project";
import type { RawImport, RawReference } from "../types";
import { isBuiltinMethod, isBuiltinName } from "./builtins";
import type { Context, Draft } from "./context";
import {
  find,
  fullName,
  isShadowed,
  type LocalClass,
  meaningOf,
  moduleOf,
  type Scope,
  type Source,
  typeOfAttribute,
  typeOfName,
} from "./scopes";
import type { Usage, Use } from "./usage";

/** Los símbolos que han salido, que son los únicos a los que se puede apuntar. */
export interface Kept {
  moduleId: ModuleId;
  /** El identificador, o `null` si el símbolo no ha salido. */
  idOf(draft: Draft): SymbolId | null;
}

/**
 * Deja listo el archivo para preguntar por sus nombres. Esconde los de import que se confundirían
 * con otra cosa del módulo, que el enlazador no distingue: los de dentro de una función que allí
 * arriba son otra cosa, y los del módulo que algo pisa después. Devuelve los que solo se importan
 * dentro de algo.
 */
export function hideClashes({ module, nested, imports }: Usage): Set<string> {
  for (const bound of module.names.values()) {
    for (const source of bound.imports) source.isHidden = bound.changedAt > source.start;
  }
  module.whole = new Set(
    imports.flatMap(({ specifier, names }) =>
      names.some(({ imported }) => imported === "*") ? [specifier] : [],
    ),
  );
  const onlyNested = new Set<string>();
  // Lo que traen arriba con cada nombre; `null` si son cosas distintas. Se mira una vez por nombre.
  const above = new Map<string, string | null>();
  const originOf = ({ specifier, imported }: Source) => `${specifier} ${imported}`;
  const aboveOf = (name: string, imports: readonly Source[]) => {
    let found = above.get(name);
    if (found === undefined) {
      const [first, ...others] = new Set(imports.map(originOf));
      found = others.length === 0 ? (first ?? "") : null;
      above.set(name, found);
    }
    return found;
  };
  for (const source of nested) {
    const bound = module.names.get(source.local);
    if (!bound) onlyNested.add(source.local);
    else {
      const origin = bound.imports.length > 0 ? aboveOf(source.local, bound.imports) : "";
      source.isHidden =
        bound.isDefinition ||
        bound.isAssigned ||
        (bound.imports.length > 0 && origin !== originOf(source));
    }
  }
  module.onlyNested = onlyNested;
  return onlyNested;
}

export function rawImports(context: Context, usage: Usage): RawImport[] {
  return [...usage.imports]
    .sort((a, b) => a.node.startIndex - b.node.startIndex)
    .map(({ specifier, typeOnly, names, node }) => ({
      specifier,
      kind: "static",
      typeOnly,
      names: names.map(({ imported, local, submodule, isHidden }) => ({
        imported,
        local: isHidden ? "" : local,
        ...(submodule !== undefined && { submodule }),
      })),
      span: context.spanOf(node),
    }));
}

type Receiver = RawReference["receiver"];

const NONE: Receiver = { kind: "none" };
const EXPRESSION: Receiver = { kind: "expression" };
const named = (name: string): Receiver => ({ kind: "name", name });
const typed = (name: string): Receiver => ({ kind: "type", name });

/**
 * La clase en cuyo cuerpo se declara, antes de usarlo, otra con ese nombre: es la base que se ve
 * desde las que van después.
 */
function holderOf({ scope, start }: Use, name: string): string | null {
  const meaning = meaningOf(scope, name);
  if (meaning.kind !== "local" || meaning.scope !== scope || scope.kind !== "class") return null;
  const { isDefinition, isAssigned, imports, changedAt } = meaning.bound;
  const isOnlyDefined = isDefinition && !isAssigned && imports.length === 0 && changedAt < start;
  return isOnlyDefined ? (scope.cls?.draft.qualifiedName ?? null) : null;
}

/** `f()` y las bases sueltas. `null`: es local, o no se sabe de quién es. */
function bare({ kind, name, scope }: Use): Receiver | null {
  const meaning = meaningOf(scope, name);
  if (meaning.kind === "local" || meaning.kind === "unsafe") return null;
  // Lo del cuerpo de una clase no es del módulo, y el enlazador no lo ve.
  if (meaning.kind === "import" && kind === "calls" && meaning.scope.kind === "class") return null;
  return NONE;
}

/** `self.f()` y `self.x.f()`, mientras `self` siga siendo el objeto. */
function onSelf({ scope }: Use, parts: readonly string[]): Receiver | undefined {
  const [root = "", attribute, more] = parts;
  const found = find(scope, root);
  if (found?.self !== root || (found.names.get(root)?.writes ?? 0) > 0) return undefined;
  if (attribute === undefined) return { kind: "self" };
  const type = more === undefined && found.cls ? typeOfAttribute(found.cls, attribute) : null;
  return type === null ? EXPRESSION : typed(type);
}

/**
 * `self.f()` y `super().f()` de una clase local son de ella o de su base: nunca de otra clase que
 * tenga un `f`.
 */
function inherited({ name }: Use, cls: LocalClass, isSuper: boolean): Receiver | null {
  if (!isSuper && (cls.body.names.has(name) || cls.assigned.has(name))) return null;
  const { base, outer } = cls;
  return base && !isShadowed(base[0] as string, outer) ? typed(base.join(".")) : null;
}

/** La clase local de cuyo método es `super()`, también desde una función de dentro. */
function localOf(scope: Scope): LocalClass | null {
  for (let at: Scope | null = scope; at; at = at.parent) {
    if (at.local) return at.local.cls;
    if (at.kind === "class") return null;
  }
  return null;
}

/** `a.b.f()`. */
function dotted(use: Use, parts: string[]): Receiver | null {
  const { kind, scope } = use;
  const [first = ""] = parts;
  const own = kind === "calls" && parts.length === 1 ? find(scope, first) : null;
  if (own?.local?.self === first && (own.names.get(first)?.writes ?? 0) === 0) {
    return inherited(use, own.local.cls, false);
  }
  const self = kind === "calls" ? onSelf(use, parts) : undefined;
  if (self !== undefined) return self;
  const [root = "", ...rest] = parts;
  const meaning = meaningOf(scope, root);
  // Del objeto que hay en una variable se sabe lo que diga su tipo.
  const typeOfRoot = (at: Scope) =>
    kind === "calls" && rest.length === 0 ? typeOfName(at, root) : null;
  switch (meaning.kind) {
    case "unsafe":
      return null;
    case "global":
    case "import":
      return named(parts.join("."));
    case "module": {
      const { imports, isDefinition } = meaning.bound;
      const type = imports.length === 0 && !isDefinition ? typeOfRoot(moduleOf(scope)) : null;
      return type === null ? named(parts.join(".")) : typed(type);
    }
    default: {
      if (kind === "extends") return null;
      const type = typeOfRoot(meaning.scope);
      return type === null ? EXPRESSION : typed(type);
    }
  }
}

/** `self.f()` cuando la clase se asigna `self.f`: puede que no se llame a lo que se ha declarado. */
function isAssignedOnSelf({ base, name, scope }: Use): boolean {
  const [root = ""] = base.kind === "chain" ? base.parts : [];
  return find(scope, root)?.cls?.attributes.has(name) === true;
}

function receiverOf(use: Use): Receiver | null {
  const { base, scope } = use;
  switch (base.kind) {
    case "none": {
      const holder = use.kind === "extends" ? holderOf(use, use.name) : null;
      return holder === null ? bare(use) : named(holder);
    }
    case "chain": {
      const holder = use.kind === "extends" ? holderOf(use, base.parts[0] as string) : null;
      return holder === null ? dotted(use, base.parts) : named(`${holder}.${base.parts.join(".")}`);
    }
    case "built":
      return isShadowed(base.type, scope) ? EXPRESSION : typed(base.type);
    case "super": {
      const local = localOf(scope);
      return local ? inherited(use, local, true) : { kind: "super" };
    }
    default:
      return EXPRESSION;
  }
}

/** Las bases de los marcos que no traen ningún verbo a una vista (R14 de la 3.2). */
const VERBLESS: ReadonlySet<string> = new Set([
  "django.views.View",
  "django.views.generic.View",
  "django.views.generic.base.View",
  "django.contrib.auth.mixins.AccessMixin",
  "django.contrib.auth.mixins.LoginRequiredMixin",
  "django.contrib.auth.mixins.PermissionRequiredMixin",
  "django.contrib.auth.mixins.UserPassesTestMixin",
  "rest_framework.views.APIView",
  "flask.views.View",
  "flask.views.MethodView",
]);

function bringsNoVerbs({ base, name, scope }: Use): boolean {
  if (base.kind !== "none" && base.kind !== "chain") return false;
  const chain = base.kind === "chain" ? [...base.parts, name] : [name];
  if (chain.length === 1 && name === "object") return meaningOf(scope, name).kind === "global";
  const full = fullName(scope, chain);
  return full !== null && VERBLESS.has(full);
}

interface Owner {
  from: RawReference["from"];
  /** Lo que ya ha salido de él. */
  seen: Set<string>;
}

export function rawReferences(
  context: Context,
  usage: Usage,
  kept: Kept,
  room: number,
): { references: RawReference[]; complete: boolean } {
  const uses = [...usage.uses].sort((a, b) => a.start - b.start);

  const owners = new Map<Draft | null, Owner>();
  const ownerOf = (owner: Draft | null): Owner => {
    let found = owners.get(owner);
    if (!found) {
      let draft = owner;
      while (draft && kept.idOf(draft) === null) draft = draft.parent;
      const id = draft && kept.idOf(draft);
      // El de quien no ha salido es el mismo que el de quien lo contiene.
      found = draft === owner ? { from: id ?? kept.moduleId, seen: new Set() } : ownerOf(draft);
      owners.set(owner, found);
    }
    return found;
  };

  const references: RawReference[] = [];
  for (const use of uses) {
    const { kind, owner, start, end } = use;
    let { name } = use;
    let receiver = receiverOf(use);
    // Una base que no se sabe cuál es sigue ocupando su sitio entre las demás.
    if (kind === "extends" && (!receiver || receiver.kind === "expression")) {
      receiver = EXPRESSION;
      name = "?";
    }
    if (!receiver) continue;
    // La herencia es de la clase o de nadie.
    if (kind === "extends" && (!owner || kept.idOf(owner) === null)) continue;
    const { from, seen } = ownerOf(owner);
    const owned = receiver.kind === "name" || receiver.kind === "type" ? receiver.name : "";
    const key = `${kind} ${receiver.kind} ${owned} ${name}`;
    if (seen.has(key)) continue;
    if (references.length >= room) return { references, complete: false };
    seen.add(key);
    references.push({
      kind,
      from,
      name,
      span: context.spanBetween({ start, end }),
      receiver,
      builtinName: receiver.kind === "none" ? isBuiltinName(name) : isBuiltinMethod(name),
      ...(kind === "extends" && bringsNoVerbs(use) && { bringsNoVerbs: true }),
      ...(receiver.kind === "self" && isAssignedOnSelf(use) && { isDoubtful: true }),
    });
  }
  return { references, complete: true };
}
