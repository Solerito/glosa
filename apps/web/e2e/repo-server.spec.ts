/** La ruta de verdad en el build. Con su propio servidor, donde GitHub es de mentira. */
import { spawn } from "node:child_process";
import { request as httpRequest, type IncomingHttpHeaders } from "node:http";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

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

test.beforeEach(({ browserName }, info) => {
  test.skip(
    info.project.name !== "chromium",
    `Pruebas de HTTP puro: no dependen del navegador (${browserName})`,
  );
});

// Peticiones que se rechazan antes de salir: valen contra el servidor de las demás pruebas.
test("rejects what it must without going out", async ({ request, baseURL }) => {
  const origin = String(baseURL);
  const post = (data: string, headers: Record<string, string> = { origin }) =>
    request.post("/api/repo", {
      data: Buffer.from(data),
      headers: { "content-type": "application/json", ...headers },
    });
  const good = JSON.stringify({ owner: "o", repo: "r", ref: null });

  for (const [reply, status, code] of [
    [await post(good, {}), 403, "forbidden"],
    [await post(good, { origin: "http://evil.test" }), 403, "forbidden"],
    [await post(good, { origin, "sec-fetch-site": "cross-site" }), 403, "forbidden"],
    [await post("{"), 400, "invalid-request"],
    [await post(good.replace('"o"', '".."')), 400, "invalid-request"],
    [await post(`${good}${" ".repeat(3000)}`), 400, "invalid-request"],
  ] as const) {
    expect(reply.status()).toBe(status);
    expect(await reply.json()).toEqual({ code });
    expect(reply.headers()["cache-control"]).toBe("no-store");
    expect(reply.headers()["x-content-type-options"]).toBe("nosniff");
  }
  for (const method of ["GET", "PUT", "DELETE", "OPTIONS", "HEAD"]) {
    const reply = await request.fetch("/api/repo?x=1", { method });
    expect(reply.status(), method).toBe(405);
    expect(reply.headers()["x-content-type-options"], method).toBe("nosniff");
  }
});

/** Manda las cabeceras y, si hay, parte del cuerpo, sin `Content-Length`. No lo acaba nunca. */
function unfinished(origin: string, headers: Record<string, string>, sent?: string) {
  return new Promise<{ status: number; headers: IncomingHttpHeaders; body: string }>(
    (resolve, reject) => {
      const outgoing = httpRequest(
        `${origin}/api/repo`,
        { method: "POST", headers: { "content-type": "application/json", ...headers } },
        (incoming) => {
          let body = "";
          incoming.setEncoding("utf8");
          incoming.on("data", (data: string) => {
            body += data;
          });
          incoming.on("end", () => {
            resolve({ status: incoming.statusCode ?? 0, headers: incoming.headers, body });
            outgoing.destroy();
          });
        },
      );
      outgoing.on("error", reject);
      outgoing.flushHeaders();
      if (sent !== undefined) outgoing.write(sent);
    },
  );
}

// Si Next guardara el cuerpo antes de llamar a la ruta, ninguna de estas tendría respuesta.
test("answers without waiting for a body it does not want", async ({ baseURL }) => {
  const origin = String(baseURL);
  for (const [reply, status, code] of [
    [await unfinished(origin, { origin: "http://evil.test" }), 403, "forbidden"],
    [await unfinished(origin, { origin }, " ".repeat(4096)), 400, "invalid-request"],
    [await unfinished(origin, { origin }, " ".repeat(1024 * 1024)), 400, "invalid-request"],
  ] as const) {
    expect(reply.status).toBe(status);
    expect(JSON.parse(reply.body)).toEqual({ code });
    expect(reply.headers["x-content-type-options"]).toBe("nosniff");
    expect(reply.headers["cache-control"]).toBe("no-store");
  }
});

test("gives up on a body that never arrives", async ({ baseURL }) => {
  // El corte de la ruta son 55 s.
  test.setTimeout(90_000);
  const origin = String(baseURL);
  const reply = await unfinished(origin, { origin }, '{"owner":');
  expect(reply.status).toBe(504);
  expect(JSON.parse(reply.body)).toEqual({ code: "timeout" });
  expect(reply.headers["x-content-type-options"]).toBe("nosniff");
});

test("streams, cuts visibly, stops on leaving and logs no names", async () => {
  const port = await freePort();
  const next = fileURLToPath(new URL("../node_modules/next/dist/bin/next", import.meta.url));
  const fake = fileURLToPath(new URL("./fake-github.cjs", import.meta.url));
  const server = spawn(
    process.execPath,
    ["--require", fake, next, "start", "--port", String(port)],
    {
      cwd: fileURLToPath(new URL("..", import.meta.url)),
      env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" },
    },
  );
  let output = "";
  for (const stream of [server.stdout, server.stderr]) {
    stream.on("data", (data: Buffer) => {
      output += data.toString();
    });
  }
  const origin = `http://localhost:${port}`;
  const ask = (repo: string, signal?: AbortSignal) =>
    fetch(`${origin}/api/repo`, {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({ owner: "marca-duena", repo, ref: null }),
      signal: signal ?? null,
    });
  const aborted = () => output.split("upstream-aborted").length - 1;

  try {
    await expect.poll(() => output, { timeout: 30_000 }).toContain("Ready");
    // Antes de pedir nada: el GitHub de mentira está puesto.
    expect((await fetch(origin)).headers.get("x-fake-github")).toBe("on");

    const ok = await ask("ok");
    expect(ok.status).toBe(200);
    expect(ok.headers.get("content-type")).toBe("application/octet-stream");
    expect(ok.headers.get("content-disposition")).toBe("attachment");
    expect(ok.headers.get("cache-control")).toBe("no-store");
    expect(ok.headers.get("x-content-type-options")).toBe("nosniff");
    expect((await ok.arrayBuffer()).byteLength).toBe(1024 * 1024);

    for (const repo of ["cut", "big"]) {
      const broken = await ask(repo);
      expect(broken.status).toBe(200);
      await expect(broken.arrayBuffer(), repo).rejects.toThrow();
    }
    await expect.poll(() => output).toContain("code=too-large");

    const before = aborted();
    const visitor = new AbortController();
    const slow = await ask("slow", visitor.signal);
    await slow.body?.getReader().read();
    visitor.abort();
    await expect.poll(aborted).toBe(before + 1);
    await expect.poll(() => output).toContain("code=cancelled");

    expect(output).not.toContain("marca-duena");
  } finally {
    server.kill();
  }
});
