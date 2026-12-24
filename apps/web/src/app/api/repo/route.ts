import { MAX_REPO_BYTES, REPO_TIMEOUT_MS } from "../../../input/github";
import { outbound } from "../../../server/outbound";
import { createRateLimit } from "../../../server/rate-limit";
import { handleRepo, type RepoDeps } from "../../../server/repo";

/**
 * Segundos, lo que da el plan gratuito. El corte propio es algo menor, para que conteste Glosa y no
 * la plataforma.
 */
export const maxDuration = 60;

const deps: RepoDeps = {
  download: outbound,
  limit: createRateLimit({
    max: 10,
    windowMs: 10 * 60_000,
    maxActive: 2,
    maxKeys: 5000,
    now: Date.now,
  }),
  now: Date.now,
  maxBytes: MAX_REPO_BYTES,
  timeoutMs: REPO_TIMEOUT_MS,
  log: (line) => console.info(line),
};

export const POST = (request: Request) => handleRepo(request, deps);

/** Sin esto, Next contesta él a `OPTIONS` con un 204. */
export const OPTIONS = () =>
  new Response(null, { status: 405, headers: { Allow: "POST", "Cache-Control": "no-store" } });
