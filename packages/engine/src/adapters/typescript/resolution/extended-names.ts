// Los archivos de los que hereda un `tsconfig`, que se pueden llamar de cualquier manera (R13 de
// la 1.4). Solo sus nombres: a cuál apunta lo decide `aliases.ts`.
import type { FilePath } from "../../../model/project";
import { field, parseConfig } from "./config-json";

/** Los mismos que se siguen al resolver. */
const MAX_EXTENDS = 16;

export function extendedNames(path: FilePath, text: string): string[] {
  if (!path.endsWith(".json")) return [];
  const parents = field(parseConfig(text), "extends");
  const written = Array.isArray(parents) ? parents.slice(0, MAX_EXTENDS) : [parents];
  return written.flatMap((parent) => {
    if (typeof parent !== "string") return [];
    const name = parent.slice(parent.lastIndexOf("/") + 1);
    return name.endsWith(".json") ? [name] : [`${name}.json`];
  });
}
