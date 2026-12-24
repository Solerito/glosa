import { spawn } from "node:child_process";
import { once } from "node:events";
import { request as httpRequest, type IncomingHttpHeaders } from "node:http";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

// Se usa `node:http` porque el cliente de Playwright normaliza `..` y las barras.

interface Reply {
  status: number;
  headers: IncomingHttpHeaders;
  policies: number;
  body: string;
}

function send(
  port: number,
  path: string,
  method = "GET",
  headers: Record<string, string> = {},
): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const outgoing = httpRequest({ host: "localhost", port, path, method, headers }, (incoming) => {
      let body = "";
      incoming.setEncoding("utf8");
      incoming.on("data", (chunk: string) => {
        body += chunk;
      });
      incoming.on("end", () => {
        const names = incoming.rawHeaders.filter((_, index) => index % 2 === 0);
        resolve({
          status: incoming.statusCode ?? 0,
          headers: incoming.headers,
          policies: names.filter((name) => name.toLowerCase() === "content-security-policy").length,
          body,
        });
      });
    });
    outgoing.on("error", reject);
    outgoing.end();
  });
}

const nonceIn = (reply: Reply): string | undefined =>
  /script-src [^;]*'nonce-([^']+)'/.exec(String(reply.headers["content-security-policy"]))?.[1];

/** Lo que un documento HTML debe cumplir para funcionar con su propia política. */
function problems(reply: Reply): string[] {
  const found: string[] = [];
  const nonce = nonceIn(reply);
  if (reply.policies !== 1) found.push(`${reply.policies} cabeceras CSP`);
  if (nonce === undefined) found.push("CSP sin nonce");
  const scripts = reply.body.match(/<script\b[^>]*>/g) ?? [];
  const blocked = scripts.filter((tag) => !tag.includes(`nonce="${nonce}"`)).length;
  if (blocked > 0) found.push(`${blocked} de ${scripts.length} scripts sin el nonce`);
  if (/<style\b(?![^>]*nonce=)/.test(reply.body)) found.push("<style> sin nonce");
  if (/<[a-z][^>]*\sstyle="/.test(reply.body)) found.push("atributos style en línea");
  const cache = String(reply.headers["cache-control"]);
  if (!cache.includes("no-store")) found.push(`cacheable: ${cache}`);
  return found;
}

test.beforeEach(({ browserName }, info) => {
  test.skip(
    info.project.name !== "chromium",
    `Pruebas de HTTP puro: no dependen del navegador (${browserName})`,
  );
});

const oddRequests: [method: string, path: string, headers?: Record<string, string>][] = [
  ["GET", "/_next/static"],
  ["GET", "/_next/static/%2e%2e/%2e%2e/x"],
  ["GET", "/_next/static/../../"],
  ["GET", "/_NEXT/STATIC/x"],
  ["GET", "/_next/image?url=%2F&w=64&q=75"],
  ["GET", "/_not-found"],
  ["GET", "/_error"],
  ["GET", "/500"],
  ["GET", "/404"],
  ["GET", "/index"],
  ["GET", "/%E0%A4%A"],
  ["GET", "/%"],
  ["GET", `/${"a".repeat(8000)}`],
  ["POST", "/"],
  ["PUT", "/no-existe"],
  ["DELETE", "/"],
  ["GET", "/", { "x-middleware-subrequest": "proxy:proxy:proxy:proxy:proxy" }],
  ["GET", "/", { "next-router-prefetch": "1" }],
  ["GET", "/", { "next-action": "abc" }],
  ["GET", "/", { "x-middleware-rewrite": "/_global-error" }],
  ["GET", "/", { "x-matched-path": "/_global-error" }],
  // Vecinas de la única ruta fuera del proxy, `/api/repo`.
  ["GET", "/API/repo"],
  ["POST", "/api/REPO"],
  ["GET", "/api/%72epo"],
  ["GET", "/%61pi/repo"],
  ["GET", "/api/repo.json"],
  ["GET", "/api/repo/x"],
  ["GET", "/api/repo%2F"],
  ["GET", "/api/repo;x"],
  ["GET", "/api/repository"],
  ["GET", "/_next/data/x/api/repo"],
];

test("every odd request that returns HTML can run under its own policy", async ({ baseURL }) => {
  const port = Number(new URL(baseURL ?? "").port);
  const failures: string[] = [];
  for (const [method, path, headers] of oddRequests) {
    const reply = await send(port, path, method, headers);
    const label = `${method} ${path.slice(0, 40)} ${JSON.stringify(headers ?? {})}`;
    if (!String(reply.headers["content-type"]).startsWith("text/html")) {
      failures.push(`${label}: no es HTML (${reply.status})`);
      continue;
    }
    failures.push(...problems(reply).map((problem) => `${label}: ${problem}`));
  }

  expect(failures).toEqual([]);
});

test("answers the slashed forms of the repository route without a document", async ({
  baseURL,
}) => {
  const port = Number(new URL(baseURL ?? "").port);
  for (const path of ["/api/repo/", "//api/repo", "/api//repo"]) {
    const reply = await send(port, path);
    expect([reply.status, reply.headers.location], path).toEqual([308, "/api/repo"]);
    expect(reply.headers["content-type"], path).toBeUndefined();
  }
});

test("serves a real favicon instead of the whole 404 page", async ({ baseURL }) => {
  const reply = await send(Number(new URL(baseURL ?? "").port), "/favicon.ico");

  expect(reply.status).toBe(200);
  expect(reply.headers["content-type"]).toContain("image/");
  expect(reply.body).not.toContain("<html");
});

// Next prerenderiza `_global-error` sin nonce, en inglés y cacheable un año.
test("the internal error page can run under its own policy and is not cached", async ({
  baseURL,
}) => {
  const reply = await send(Number(new URL(baseURL ?? "").port), "/_global-error");

  expect(reply.status).toBe(404);
  expect(reply.headers["content-type"]).toContain("text/html");
  expect(problems(reply)).toEqual([]);
});

const internalErrorVariants: [method: string, path: string, headers?: Record<string, string>][] = [
  ["GET", "/_global-error/"],
  ["GET", "//_global-error"],
  ["GET", "/_global-error?_rsc=x"],
  ["GET", "/_global-error", { rsc: "1" }],
  ["GET", "/_global-error", { "if-none-match": "*" }],
  ["HEAD", "/_global-error"],
  ["GET", "/_global-error.rsc"],
  ["GET", "/_global%2Derror"],
  ["GET", "/%5Fglobal-error"],
  ["GET", "/_GLOBAL-ERROR"],
  ["GET", "/_global-error.segments/_tree.segment.rsc"],
];

test("no variant of the internal error route serves the prerendered page", async ({ baseURL }) => {
  const port = Number(new URL(baseURL ?? "").port);
  for (const [method, path, headers] of internalErrorVariants) {
    let reply = await send(port, path, method, headers);
    // Next normaliza las barras antes de llegar al proxy: se sigue la redirección.
    if (reply.status === 308) {
      reply = await send(port, String(reply.headers.location), method, headers);
    }
    const label = `${method} ${path} ${JSON.stringify(headers ?? {})}`;
    expect(reply.status, label).toBe(404);
    expect(String(reply.headers["cache-control"]), label).toContain("no-store");
    expect(reply.body, label).not.toContain("__next_error__");
  }
});

test("never repeats a nonce and matches header and HTML under concurrency", async ({ baseURL }) => {
  const port = Number(new URL(baseURL ?? "").port);
  const replies = await Promise.all(
    Array.from({ length: 300 }, (_, index) => send(port, index % 2 ? "/" : `/no-${index}`)),
  );

  const nonces = replies.map(nonceIn);
  expect(new Set(nonces).size).toBe(replies.length);
  expect(replies.flatMap(problems)).toEqual([]);
});

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.on("error", reject);
    probe.listen(0, () => {
      const address = probe.address();
      probe.close(() => resolve(typeof address === "object" && address ? address.port : 0));
    });
  });
}

// Con su propio servidor: el de Playwright no deja leer su salida desde la prueba.
test("does not write requested URLs to the server output", async () => {
  const port = await freePort();
  const next = fileURLToPath(new URL("../node_modules/next/dist/bin/next", import.meta.url));
  const server = spawn(process.execPath, [next, "start", "--port", String(port)], {
    cwd: fileURLToPath(new URL("..", import.meta.url)),
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" },
  });
  let output = "";
  for (const stream of [server.stdout, server.stderr]) {
    stream.on("data", (chunk: Buffer) => {
      output += chunk.toString();
    });
  }

  try {
    await expect.poll(() => output, { timeout: 30_000 }).toContain("Ready");
    for (const path of [
      "/_next/image?url=https%3A%2F%2Fmarca.example%2Fsecreto.ts&w=64&q=75",
      "/_next/image?url=%2Fmarca.ts&w=64&q=75",
      "/marca-clientes.ts",
      "/marca%0Alinea",
      "/marca/%E0%A4%A",
      "/_next/static/marca.js",
      "/_next/static/%marca",
      "/marca.rsc",
      "/?f=marca",
    ]) {
      await send(port, path);
    }
  } finally {
    const closed = once(server, "close");
    server.kill();
    await closed;
  }

  expect(output).not.toContain("marca");
});
