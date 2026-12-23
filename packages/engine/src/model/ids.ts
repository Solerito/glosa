import type { FilePath, ModuleId, SymbolId } from "./project";

// `%` también: si no, el nombre `%23` se confundiría con un `#` escapado.
const ESCAPES: Record<string, string> = { "%": "%25", "#": "%23", "~": "%7E" };
const escapePart = (text: string) => text.replace(/[%#~]/g, (char) => ESCAPES[char] ?? char);

/** Un identificador se compara: no se trocea para sacar la ruta. */
export function moduleId(path: FilePath): ModuleId {
  return `m:${escapePart(path)}`;
}

/**
 * `n` empieza en 0 y cuenta los símbolos del archivo con el mismo `qualifiedName`, en orden de
 * aparición: así añadir o mover un símbolo no cambia el identificador de los de otro nombre.
 */
export function symbolId(path: FilePath, qualifiedName: string, n: number): SymbolId {
  return `s:${escapePart(path)}#${escapePart(qualifiedName)}~${n}`;
}
