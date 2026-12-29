// El nombre del paquete de un import de fuera (R11 de la 2.5). Cuando el análisis no ha visto un
// paquete declarado, lo que hay es el texto del import.
import { withoutNodePrefix } from "../../model/conventions";

/** Una dirección o unos datos escritos en el propio import. */
const NOT_A_PACKAGE = /^(?:data|blob):|:\/\//i;

/** El espacio de nombres de la plataforma .NET: no es de ningún paquete, y sale en una sola caja. */
const PLATFORM = "System";

/** `null` si no es un paquete. `fs`, `node:fs` y `fs/promises` son `fs`; `System.Linq`, `System`. */
export function packageOf(name: string, packageName: string | null): string | null {
  if (packageName !== null) return packageName;
  if (NOT_A_PACKAGE.test(name)) return null;
  if (name.startsWith(`${PLATFORM}.`)) return PLATFORM;
  const bare = withoutNodePrefix(name);
  // Otro prefijo, como `bun:`, se queda como está.
  if (bare.includes(":")) return bare;
  const slash = bare.indexOf("/");
  return slash > 0 ? bare.slice(0, slash) : bare;
}
