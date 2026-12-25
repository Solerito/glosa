/** El nombre de lo que se descarga: el del proyecto y el del diagrama, válido en Windows. */
const FORBIDDEN = /[<>:"/\\|?*]|\p{Cc}|\p{Cf}|\p{Cs}/gu;
const RESERVED = /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$) *(?:\.|$)/i;
const MAX_NAME = 100;

export function diagramFileName(project: string, slug: string, extension: string): string {
  const safe = project
    .replace(FORBIDDEN, "_")
    // Al principio esconden el archivo o el navegador los quita.
    .replace(/^[.\s]+/u, "");
  const name = [...safe].slice(0, MAX_NAME).join("").trim() || "proyecto";
  const file = `${name}-${slug}.${extension}`;
  // Windows mira lo que hay antes del primer punto.
  return RESERVED.test(file) ? `_${file}` : file;
}
