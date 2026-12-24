/** `POST /api/repo`: descarga el zip de un repositorio público y lo pasa sin guardarlo. */
import { isOwner, isRef, isRepo, type RepoErrorCode, type RepoRequest } from "../input/github";
import type { OutboundOptions } from "./outbound";
import type { RateLimit } from "./rate-limit";

export interface RepoDeps {
  /** En producción, `outbound`. */
  download: (url: URL, options: OutboundOptions) => Promise<Response>;
  limit: RateLimit;
  now: () => number;
  maxBytes: number;
  timeoutMs: number;
  /** Solo un código y una duración: nada de lo pedido. */
  log: (line: string) => void;
}

const MAX_BODY_BYTES = 2048;

const STATUS: Record<RepoErrorCode, number> = {
  "invalid-request": 400,
  forbidden: 403,
  "not-found": 404,
  "too-large": 413,
  "rate-limited": 429,
  unavailable: 502,
  timeout: 504,
};

class RepoError extends Error {
  constructor(
    readonly code: RepoErrorCode,
    readonly retryAfter?: number,
  ) {
    super(code);
  }
}

/** Mismo origen: el `Origin` es el sitio al que se ha pedido. */
function isSameOrigin({ headers, url }: Request): boolean {
  const site = headers.get("sec-fetch-site");
  if (site !== null && site !== "same-origin") return false;
  const host = headers.get("host");
  const protocol = headers.get("x-forwarded-proto") ?? new URL(url).protocol.slice(0, -1);
  return host !== null && headers.get("origin") === `${protocol}://${host}`;
}

/**
 * Lee como mucho `MAX_BODY_BYTES`, diga lo que diga `Content-Length`, y no espera más que `signal`:
 * cancelar el lector resuelve la lectura que estuviera esperando.
 */
async function readBody(request: Request, signal: AbortSignal): Promise<string> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  const reader = request.body?.getReader();
  const stop = () => void reader?.cancel().catch(() => {});
  signal.addEventListener("abort", stop, { once: true });
  try {
    while (reader) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_BODY_BYTES) {
        stop();
        throw new RepoError("invalid-request");
      }
      chunks.push(value);
    }
  } finally {
    signal.removeEventListener("abort", stop);
  }
  signal.throwIfAborted();
  return new Blob(chunks as BlobPart[]).text();
}

async function parseRequest(request: Request, signal: AbortSignal): Promise<RepoRequest> {
  const type = request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
  if (type !== "application/json") throw new RepoError("invalid-request");
  let body: unknown;
  try {
    body = JSON.parse(await readBody(request, signal));
  } catch {
    // Un cuerpo que no llega a tiempo no es un cuerpo mal escrito.
    signal.throwIfAborted();
    throw new RepoError("invalid-request");
  }
  if (typeof body !== "object" || body === null) throw new RepoError("invalid-request");
  const { owner, repo, ref, ...extra } = body as Record<string, unknown>;
  if (
    Object.keys(extra).length > 0 ||
    typeof owner !== "string" ||
    typeof repo !== "string" ||
    !isOwner(owner) ||
    !isRepo(repo) ||
    !(ref === null || (typeof ref === "string" && isRef(ref)))
  ) {
    throw new RepoError("invalid-request");
  }
  return { owner, repo, ref };
}

/** El host es fijo y cada parte va codificada: nada de lo recibido lo cambia. */
export function archiveUrl({ owner, repo, ref }: RepoRequest): URL {
  const encoded = (ref ?? "HEAD").split("/").map(encodeURIComponent).join("/");
  return new URL(
    `https://codeload.github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/zip/${encoded}`,
  );
}

/** En Vercel esta cabecera la pone la plataforma; sin ella, todos comparten cubo. */
const clientKey = (headers: Headers) =>
  headers.get("x-forwarded-for")?.split(",")[0]?.trim().slice(0, 64) || "unknown";

/** Las firmas de un zip con entradas y de uno vacío. */
const isZip = (bytes: Uint8Array) =>
  bytes[0] === 0x50 &&
  bytes[1] === 0x4b &&
  ((bytes[2] === 3 && bytes[3] === 4) || (bytes[2] === 5 && bytes[3] === 6));

function errorResponse({ code, retryAfter }: RepoError): Response {
  const headers = new Headers({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
  if (retryAfter !== undefined) headers.set("Retry-After", String(retryAfter));
  return Response.json({ code }, { status: STATUS[code], headers });
}

export async function handleRepo(request: Request, deps: RepoDeps): Promise<Response> {
  const started = deps.now();
  const upstream = new AbortController();
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(), deps.timeoutMs);
  const signal = AbortSignal.any([request.signal, upstream.signal, deadline.signal]);
  let release = () => {};
  let finished = false;

  /** Todos los finales pasan por aquí, una sola vez. */
  function finish(code: RepoErrorCode | "ok" | "cancelled") {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    release();
    if (code !== "ok") upstream.abort();
    deps.log(`repo code=${code} ms=${Math.round(deps.now() - started)}`);
  }

  /** Por qué se ha roto la descarga. */
  const cause = (): RepoErrorCode | "cancelled" => {
    if (request.signal.aborted) return "cancelled";
    return deadline.signal.aborted ? "timeout" : "unavailable";
  };

  try {
    if (!isSameOrigin(request)) throw new RepoError("forbidden");
    const wanted = await parseRequest(request, signal);
    const admission = deps.limit.acquire(clientKey(request.headers));
    if (!admission.ok) throw new RepoError("rate-limited", admission.retryAfter);
    release = admission.release;

    const response = await deps.download(archiveUrl(wanted), {
      signal,
      timeoutMs: deps.timeoutMs,
    });
    if (response.status === 404) throw new RepoError("not-found");
    if (response.status !== 200 || !response.body) throw new RepoError("unavailable");
    if (Number(response.headers.get("content-length")) > deps.maxBytes) {
      throw new RepoError("too-large");
    }

    const reader = response.body.getReader();
    const head: Uint8Array[] = [];
    let received = 0;
    // Antes de contestar 200 se mira que lo primero sea un zip.
    while (received < 4) {
      const { done, value } = await reader.read();
      if (done) throw new RepoError("unavailable");
      head.push(value);
      received += value.byteLength;
      if (received > deps.maxBytes) throw new RepoError("too-large");
    }
    const first = new Uint8Array(received);
    let offset = 0;
    for (const chunk of head) {
      first.set(chunk, offset);
      offset += chunk.byteLength;
    }
    if (!isZip(first)) throw new RepoError("unavailable");
    signal.throwIfAborted();

    // El flujo acaba en error, nunca en un final limpio: el navegador lo distingue.
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(first);
        signal.addEventListener("abort", () => {
          if (finished) return;
          finish(cause());
          controller.error(new Error("repo-cut"));
        });
      },
      // Solo se lee de GitHub cuando el navegador pide más.
      async pull(controller) {
        try {
          const { done, value } = await reader.read();
          if (finished) return;
          if (done) {
            finish("ok");
            controller.close();
            return;
          }
          received += value.byteLength;
          if (received > deps.maxBytes) {
            finish("too-large");
            controller.error(new Error("repo-cut"));
            return;
          }
          controller.enqueue(value);
        } catch {
          if (finished) return;
          finish(cause());
          controller.error(new Error("repo-cut"));
        }
      },
      cancel() {
        finish("cancelled");
      },
    });

    return new Response(body, {
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Disposition": "attachment",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    const known = error instanceof RepoError ? error : null;
    const code = known?.code ?? cause();
    finish(code);
    return errorResponse(known ?? new RepoError(code === "cancelled" ? "unavailable" : code));
  }
}
