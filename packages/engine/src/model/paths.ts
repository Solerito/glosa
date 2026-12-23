/**
 * Relativa y segura: con `/`, sin unidad de Windows, sin NUL y sin tramos vacíos, `.` o `..`.
 * Los vacíos y `.` no se salen de la raíz, pero harían dos rutas distintas del mismo archivo.
 */
export function isSafePath(path: string): boolean {
  if (path.includes("\\") || path.includes("\0") || /^[A-Za-z]:/.test(path)) return false;
  return path.split("/").every((part) => part !== "" && part !== "." && part !== "..");
}
