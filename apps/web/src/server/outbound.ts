/** El único sitio del servidor que hace peticiones hacia fuera (`PLAN.md` 7). */
import "server-only";

const ALLOWED_HOSTS: ReadonlySet<string> = new Set(["codeload.github.com"]);

export interface OutboundOptions {
  timeoutMs: number;
  signal: AbortSignal;
}

/** Sin redirecciones, credenciales ni cabeceras de nadie. */
export async function outbound(url: URL, { timeoutMs, signal }: OutboundOptions) {
  const { protocol, hostname, port, username, password } = url;
  if (protocol !== "https:" || !ALLOWED_HOSTS.has(hostname) || port || username || password) {
    throw new Error("outbound-blocked");
  }
  return fetch(url, {
    redirect: "error",
    credentials: "omit",
    cache: "no-store",
    referrerPolicy: "no-referrer",
    signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
  });
}
