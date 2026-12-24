// Comprueba las cabeceras y la CSP de una Glosa ya en marcha, local o desplegada (R14 de la 1.12).
// Uso: node scripts/check-headers.mjs <url>. No pide nada a GitHub.
// Las políticas se leen del propio código: con Node 24, un `.ts` sin más se importa tal cual.
import { buildDocumentCsp, STATIC_ASSET_CSP } from "../src/server/csp.ts";

const TIMEOUT_MS = 15_000;
const GRAMMARS = ["runtime", "typescript", "tsx", "javascript", "python", "csharp"];

const address = process.argv[2];
if (!address || !/^https?:\/\//.test(address)) {
  console.error("Uso: pnpm check:headers <url>, por ejemplo http://localhost:3000");
  process.exit(2);
}
const base = new URL(address).origin;

const problems = [];
let checked = 0;
/** Apunta `what` si no se cumple `ok`. */
function expect(ok, what) {
  checked += 1;
  if (!ok) problems.push(what);
}

const ask = (path, init) =>
  fetch(new URL(path, base), {
    redirect: "manual",
    signal: AbortSignal.timeout(TIMEOUT_MS),
    ...init,
  });

function common(path, { headers }) {
  expect(headers.get("x-content-type-options") === "nosniff", `${path}: falta nosniff`);
  expect(
    headers.get("referrer-policy") === "no-referrer",
    `${path}: Referrer-Policy no es no-referrer`,
  );
  expect(!headers.has("x-powered-by"), `${path}: sobra X-Powered-By`);
}

const nonceOf = (csp) => /'nonce-([^']+)'/.exec(csp)?.[1];

async function document(path, status) {
  const response = await ask(path);
  const html = await response.text();
  expect(response.status === status, `${path}: responde ${response.status} y no ${status}`);
  common(path, response);
  const csp = response.headers.get("content-security-policy") ?? "";
  const nonce = nonceOf(csp);
  expect(csp !== "", `${path}: sin Content-Security-Policy`);
  for (const forbidden of ["'unsafe-inline'", "'unsafe-eval'"]) {
    expect(!csp.includes(forbidden), `${path}: la CSP lleva ${forbidden}`);
  }
  // Las mismas directivas que escribe `src/server/csp.ts`, ni una más.
  expect(
    nonce !== undefined && csp === buildDocumentCsp(nonce, "production"),
    `${path}: la CSP no es la de src/server/csp.ts: ${csp}`,
  );
  const scripts = html.match(/<script\b[^>]*>/g) ?? [];
  expect(scripts.length > 0, `${path}: no trae ningún script`);
  expect(
    scripts.every((tag) => tag.includes(`nonce="${nonce}"`)),
    `${path}: hay scripts sin el nonce de la cabecera (¿página cacheada?)`,
  );
  return { nonce, html };
}

async function documents() {
  const missing = "/no-existe-comprobacion";
  let script;
  for (const [path, status] of [
    ["/", 200],
    ["/proyecto", 200],
    ["/privacidad", 200],
    [missing, 404],
  ]) {
    const first = await document(path, status);
    const second = await document(path, status);
    expect(first.nonce !== second.nonce, `${path}: el nonce se repite entre dos peticiones`);
    // Vercel puede añadir una consulta, como `?dpl=…`.
    script ??= /src="(\/_next\/static\/[^"?]+\.js(?:\?[^"]*)?)"/
      .exec(first.html)?.[1]
      .replaceAll("&amp;", "&");
  }
  return script;
}

async function staticScript(path) {
  expect(path !== undefined, "/: no enlaza ningún script de /_next/static/");
  if (path === undefined) return;
  const response = await ask(path);
  await response.arrayBuffer();
  expect(response.status === 200, `${path}: responde ${response.status}`);
  common(path, response);
  expect(
    response.headers.get("content-security-policy") === STATIC_ASSET_CSP,
    `${path}: la CSP de los estáticos no es la esperada`,
  );
}

/** Ninguna de las tres llega a pedir nada a GitHub: fallan antes. */
async function repoRoute() {
  for (const method of ["GET", "OPTIONS"]) {
    const response = await ask("/api/repo", { method });
    await response.arrayBuffer();
    expect(response.status === 405, `${method} /api/repo: responde ${response.status} y no 405`);
  }
  const response = await ask("/api/repo", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "https://otro.example" },
    body: JSON.stringify({ owner: "a", repo: "b", ref: null }),
  });
  await response.arrayBuffer();
  expect(
    response.status === 403,
    `POST /api/repo desde otro origen: responde ${response.status} y no 403`,
  );
  common("POST /api/repo", response);
}

async function grammars() {
  for (const name of GRAMMARS) {
    const path = `/grammars/${name}.wasm`;
    const response = await ask(path);
    const bytes = new Uint8Array(await response.arrayBuffer());
    expect(response.status === 200, `${path}: responde ${response.status}`);
    expect(
      response.headers.get("content-type")?.split(";")[0] === "application/wasm",
      `${path}: llega como ${response.headers.get("content-type")} y no application/wasm`,
    );
    expect(
      [0, 97, 115, 109].every((byte, at) => bytes[at] === byte),
      `${path}: no es un wasm`,
    );
  }
}

try {
  const script = await documents();
  await staticScript(script);
  await repoRoute();
  await grammars();
} catch (error) {
  problems.push(`No se ha podido pedir ${base}: ${error.cause?.message ?? error.message}`);
}

if (problems.length > 0) {
  console.error([...new Set(problems)].map((problem) => `- ${problem}`).join("\n"));
  console.error(`${base}: falla.`);
  process.exitCode = 1;
} else console.log(`${base}: ${checked} comprobaciones, todas bien.`);
