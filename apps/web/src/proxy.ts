import { type NextRequest, NextResponse } from "next/server";
import { buildDocumentCsp } from "./server/csp";

export function proxy(request: NextRequest): NextResponse {
  const nonce = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64");
  const csp = buildDocumentCsp(nonce, process.env.NODE_ENV);

  // Next lee el nonce de la CSP de la petición. Se sobrescribe lo que mande el cliente.
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("Content-Security-Policy", csp);
  requestHeaders.delete("Content-Security-Policy-Report-Only");

  const options = { request: { headers: requestHeaders } };
  // Next prerenderiza su `_global-error` interno, sin nonce y cacheable, y lo sirve por
  // esta ruta a cualquiera. Un `global-error.tsx` propio no lo sustituye: se responde el 404.
  const response =
    request.nextUrl.pathname === "/_global-error"
      ? NextResponse.rewrite(new URL("/no-encontrado", request.url), options)
      : NextResponse.next(options);
  response.headers.set("Content-Security-Policy", csp);
  return response;
}

// Todo menos los estáticos, que llevan su CSP fija, y la ruta exacta `/api/repo`: con el proxy
// delante, Next guarda hasta 10 MB del cuerpo antes de llamarla, así que ni su tope ni su corte
// valdrían. No responde documentos. No se excluyen las precargas: bastaría mandar su cabecera para
// recibir un documento sin CSP.
export const config = {
  matcher: ["/((?!_next/static/|api/repo$).*)"],
};
