// El nombre del paquete de un import de fuera (R11 de la 2.5). Cuando el análisis no ha visto un
// paquete declarado, lo que hay es el texto del import.
import { platformNamespace, withoutNodePrefix } from "../../model/conventions";

/** Una dirección o unos datos escritos en el propio import. */
const NOT_A_PACKAGE = /^(?:data|blob):|:\/\//i;

/** `null` si no es un paquete. `fs`, `node:fs` y `fs/promises` son `fs`; `System.Linq`, `System`. */
export function packageOf(
  name: string,
  packageName: string | null,
  language: string,
): string | null {
  if (packageName !== null) return packageName;
  if (NOT_A_PACKAGE.test(name)) return null;
  const platform = platformNamespace(name, language);
  if (platform !== null) return platform;
  const bare = withoutNodePrefix(name);
  // Otro prefijo, como `bun:`, se queda como está.
  if (bare.includes(":")) return bare;
  const slash = bare.indexOf("/");
  return slash > 0 ? bare.slice(0, slash) : bare;
}
