// Qué se ve desde fuera (R11).
import type { Draft } from "./context";
import type { Declarations } from "./declarations";

export interface Exported {
  name: string;
  draft: Draft | null;
  from: string | null;
}

/** Como `import *`: lo que empieza por `_` no sale, tampoco `__version__`. */
const isShown = (name: string) => !name.startsWith("_");

/** La primera de las que se llaman así: con sobrecargas, es a la que se apunta. */
function firstByName(drafts: readonly Draft[]): Map<string, Draft> {
  const found = new Map<string, Draft>();
  for (const draft of drafts) {
    if (!draft.parent && !found.has(draft.name)) found.set(draft.name, draft);
  }
  return found;
}

/** `drafts` llega en orden de aparición. `isPackage`: es un `__init__`. */
export function resolveExports(
  drafts: readonly Draft[],
  { all, imports }: Declarations,
  isPackage: boolean,
  isPrivateModule: boolean,
): Exported[] {
  const declared = firstByName(drafts);
  const found = new Map<string, Exported>();
  if (all) {
    const imported = new Map(imports.map((item) => [item.name, item.from]));
    for (const name of all) {
      const draft = declared.get(name) ?? null;
      found.set(name, { name, draft, from: draft ? null : (imported.get(name) ?? null) });
    }
    return [...found.values()];
  }

  const ordered = [...declared.values()]
    .filter((draft) => draft.visibility === "public" && isShown(draft.name))
    .map((draft) => ({ at: draft.span.startOffset, name: draft.name, draft, from: null }));
  const reexported =
    isPackage && !isPrivateModule
      ? imports
          .filter(({ name, from }) => from.startsWith(".") && isShown(name) && !declared.has(name))
          .map(({ name, from, at }) => ({ at, name, draft: null, from }))
      : [];
  for (const { name, draft, from } of [...ordered, ...reexported].sort((a, b) => a.at - b.at)) {
    // Cada `from .x import *` cuenta: el nombre es el mismo y traen cosas distintas.
    const key = name === "*" ? `* ${from}` : name;
    if (!found.has(key)) found.set(key, { name, draft, from });
  }
  return [...found.values()];
}
