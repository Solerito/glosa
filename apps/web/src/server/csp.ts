// Sin imports: también lo carga `next.config.ts`.

/** CSP de las respuestas de `/_next/static/*`; la que importa es la del script de un worker. */
export const STATIC_ASSET_CSP =
  "default-src 'none'; connect-src 'self'; script-src 'self' 'wasm-unsafe-eval'";

/**
 * CSP de los documentos.
 *
 * Falla cerrada: solo el valor exacto `development` añade `'unsafe-eval'`, que React
 * necesita para depurar. No lleva `upgrade-insecure-requests`: WebKit lo aplica
 * también a `http://localhost` y rompe la página.
 */
export function buildDocumentCsp(nonce: string, nodeEnv: string | undefined): string {
  const scriptSrc = [
    "script-src 'self'",
    `'nonce-${nonce}'`,
    "'strict-dynamic'",
    "'wasm-unsafe-eval'",
  ];
  if (nodeEnv === "development") scriptSrc.push("'unsafe-eval'");

  return [
    "default-src 'self'",
    scriptSrc.join(" "),
    `style-src 'self' 'nonce-${nonce}'`,
    "img-src 'self'",
    "font-src 'self'",
    "connect-src 'self'",
    "worker-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}
