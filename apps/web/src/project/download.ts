/** Entrega un archivo hecho en el navegador, sin pasar por ningún servidor. */

/** El navegador lee el `Blob` después del clic: revocar en el acto puede cortar la descarga. */
export const REVOKE_AFTER_MS = 60_000;

export function saveFile(fileName: string, mimeType: string, bytes: Uint8Array): void {
  const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mimeType }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), REVOKE_AFTER_MS);
}
