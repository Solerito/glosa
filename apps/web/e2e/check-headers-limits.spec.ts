/** Más formas de estar mal que `pnpm check:headers` tiene que ver (R14 de la 1.12). */
import { execFile } from "node:child_process";
import {
  createServer,
  request as httpRequest,
  type IncomingHttpHeaders,
  type RequestListener,
} from "node:http";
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

async function serve(listener: RequestListener) {
  const server = createServer(listener);
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const { port } = server.address() as AddressInfo;
  const close = () => {
    server.closeAllConnections();
    server.close();
  };
  return { url: `http://localhost:${port}`, close };
}

interface Reply {
  status: number;
  headers: IncomingHttpHeaders;
  body: Buffer;
}

/** El servidor de verdad por delante, con la respuesta cambiada. */
const proxy = (change: (reply: Reply, path: string) => void) =>
  serve((incoming, outgoing) => {
    const { method, url: path = "/" } = incoming;
    // Sin comprimir: cambiar un cuerpo comprimido lo estropea, y fallaría por eso y no por el cambio.
    const headers = { ...incoming.headers, "accept-encoding": "identity" };
    const forwarded = httpRequest(
      { host: "localhost", port: 3100, method, path, headers },
      (real) => {
        const chunks: Buffer[] = [];
        real.on("data", (chunk) => chunks.push(chunk));
        real.on("end", () => {
          const reply = {
            status: real.statusCode ?? 500,
            headers: { ...real.headers },
            body: Buffer.concat(chunks),
          };
          change(reply, path);
          delete reply.headers["content-length"];
          delete reply.headers["transfer-encoding"];
          outgoing.writeHead(reply.status, reply.headers);
          outgoing.end(reply.body);
        });
      },
    );
    incoming.pipe(forwarded);
  });

test.beforeEach(({ browserName }, info) => {
  test.skip(
    info.project.name !== "chromium",
    `No depende del navegador, y ya se prueba en Chromium (${browserName})`,
  );
});

const csp = (change: (value: string) => string) => (reply: Reply) => {
  const value = reply.headers["content-security-policy"];
  if (typeof value === "string" && value.includes("nonce-")) {
    reply.headers["content-security-policy"] = change(value);
  }
};

/** Lo que cambia y, donde se toca el cuerpo, el fallo que tiene que decir. */
const bad: [string, (reply: Reply, path: string) => void, RegExp?][] = [
  ["no CSP", (reply) => delete reply.headers["content-security-policy"]],
  ["a missing directive", csp((value) => value.replace("; object-src 'none'", ""))],
  ["an extra directive", csp((value) => `${value}; media-src *`)],
  ["a wider connect-src", csp((value) => value.replace("connect-src 'self'", "connect-src *"))],
  [
    "a cached page, with the same nonce every time",
    (reply) => {
      const value = reply.headers["content-security-policy"];
      const nonce = /'nonce-([^']+)'/.exec(String(value))?.[1];
      if (!nonce) return;
      reply.headers["content-security-policy"] = String(value).replaceAll(nonce, "fijo");
      reply.body = Buffer.from(reply.body.toString().replaceAll(nonce, "fijo"));
    },
    /el nonce se repite/,
  ],
  [
    "scripts without the nonce",
    (reply, path) => {
      if (path === "/") reply.body = Buffer.from(reply.body.toString().replaceAll("nonce=", "n="));
    },
    /hay scripts sin el nonce/,
  ],
  ["a leaky Referrer-Policy", (reply) => (reply.headers["referrer-policy"] = "unsafe-url")],
  [
    "no CSP on the static files",
    (reply, path) => {
      if (path.startsWith("/_next/static/")) delete reply.headers["content-security-policy"];
    },
  ],
  [
    "a redirect to another site",
    (reply) => {
      reply.status = 308;
      reply.headers = { location: "https://otro.example/" };
    },
  ],
  [
    "a protected Vercel site",
    (reply) => {
      reply.status = 401;
      reply.headers = { "content-type": "text/html", "x-content-type-options": "nosniff" };
      reply.body = Buffer.from("<html>Authentication Required</html>");
    },
  ],
  [
    "a wasm that is a page",
    (reply, path) => {
      if (path.endsWith(".wasm")) reply.body = Buffer.from("<html></html>");
    },
    /no es un wasm/,
  ],
  [
    "a document without any script",
    (reply, path) => {
      if (path !== "/privacidad") return;
      reply.body = Buffer.from(reply.body.toString().replace(/<script\b.*?<\/script>/gs, ""));
    },
    /\/privacidad: no trae ningún script/,
  ],
  [
    "a repo route open to other origins",
    (reply, path) => {
      if (path === "/api/repo" && reply.status === 403) reply.status = 200;
    },
  ],
];

for (const [what, change, message] of bad) {
  test(`R14: fails with ${what}`, async () => {
    const server = await proxy(change);
    try {
      const { code, output } = await run(server.url);
      expect(output).toContain("falla.");
      if (message) expect(output).toMatch(message);
      expect(code).toBe(1);
    } finally {
      server.close();
    }
  });
}

test("R14: the unchanged proxy passes, so the cases above fail for their change", async () => {
  const server = await proxy(() => {});
  try {
    expect((await run(server.url)).code).toBe(0);
  } finally {
    server.close();
  }
});

test("R14: scripts with a query, as Vercel may add, still pass", async () => {
  const asked: string[] = [];
  const server = await proxy((reply, path) => {
    asked.push(path);
    if (!String(reply.headers["content-type"]).startsWith("text/html")) return;
    reply.body = Buffer.from(
      reply.body.toString().replace(/(src="\/_next\/static\/[^"]+\.js)"/g, '$1?dpl=dpl_abc"'),
    );
  });
  try {
    const { code, output } = await run(server.url);
    expect(output).toContain("todas bien");
    expect(code).toBe(0);
    expect(asked.some((path) => path.endsWith(".js?dpl=dpl_abc"))).toBe(true);
  } finally {
    server.close();
  }
});

test("R14: a path or a final slash in the address does not matter", async ({ baseURL }) => {
  for (const address of [`${baseURL}/`, `${baseURL}/proyecto/`]) {
    expect((await run(address)).code).toBe(0);
  }
});

test("R14: a badly written address is not green", async () => {
  for (const address of ["localhost:3100", "htp://localhost:3100", "http://", ""]) {
    expect([address, (await run(address)).code === 0]).toEqual([address, false]);
  }
});

test("R14: a server that is not there, or never answers, is not green", async () => {
  test.setTimeout(60_000);
  const silent = await serve(() => {});
  try {
    const hung = await run(silent.url);
    expect([hung.code, hung.output.includes("No se ha podido pedir")]).toEqual([1, true]);
  } finally {
    silent.close();
  }
  const gone = await run(silent.url);
  expect([gone.code, gone.output.includes("No se ha podido pedir")]).toEqual([1, true]);
});
