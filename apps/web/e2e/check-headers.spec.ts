/** `pnpm check:headers` contra el build local, y que sepa fallar (R14 de la 1.12). */
import { execFile } from "node:child_process";
import { createServer, request as httpRequest, type OutgoingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

const script = fileURLToPath(new URL("../scripts/check-headers.mjs", import.meta.url));

const run = (url: string) =>
  new Promise<{ code: number; output: string }>((resolve) => {
    execFile(process.execPath, [script, url], (error, stdout, stderr) => {
      resolve({ code: Number(error?.code ?? 0), output: stdout + stderr });
    });
  });

/** El servidor de verdad por delante, con las cabeceras cambiadas. */
async function proxy(change: (headers: OutgoingHttpHeaders, path: string) => void) {
  const server = createServer((incoming, outgoing) => {
    const { method, url: path = "/", headers } = incoming;
    const forwarded = httpRequest(
      { host: "localhost", port: 3100, method, path, headers },
      (reply) => {
        const changed: OutgoingHttpHeaders = { ...reply.headers };
        change(changed, path);
        outgoing.writeHead(reply.statusCode ?? 500, changed);
        reply.pipe(outgoing);
      },
    );
    incoming.pipe(forwarded);
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const { port } = server.address() as AddressInfo;
  return { url: `http://localhost:${port}`, close: () => server.close() };
}

test.beforeEach(({ browserName }, info) => {
  test.skip(
    info.project.name !== "chromium",
    `No depende del navegador, y ya se prueba en Chromium (${browserName})`,
  );
});

test("R14: passes against the local build", async ({ baseURL }) => {
  const { code, output } = await run(baseURL as string);
  expect(output).toContain("todas bien");
  expect(code).toBe(0);
});

const bad: [string, (headers: OutgoingHttpHeaders, path: string) => void, RegExp][] = [
  [
    "unsafe-inline",
    (headers) => {
      const csp = headers["content-security-policy"];
      if (csp) headers["content-security-policy"] = `${csp}; style-src-attr 'unsafe-inline'`;
    },
    /la CSP lleva 'unsafe-inline'/,
  ],
  [
    "a missing nosniff",
    (headers) => {
      delete headers["x-content-type-options"];
    },
    /falta nosniff/,
  ],
  [
    "X-Powered-By",
    (headers) => {
      headers["x-powered-by"] = "Next.js";
    },
    /sobra X-Powered-By/,
  ],
  [
    "a wasm of the wrong type",
    (headers, path) => {
      if (path.endsWith(".wasm")) headers["content-type"] = "text/plain";
    },
    /no application\/wasm/,
  ],
];

for (const [what, change, message] of bad) {
  test(`R14: fails with ${what}`, async () => {
    const server = await proxy(change);
    try {
      const { code, output } = await run(server.url);
      expect(output).toMatch(message);
      expect(code).toBe(1);
    } finally {
      server.close();
    }
  });
}
