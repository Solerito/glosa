import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import * as route from "../src/app/api/repo/route";
import { outbound } from "../src/server/outbound";
import { createRateLimit } from "../src/server/rate-limit";
import { handleRepo, type RepoDeps } from "../src/server/repo";

const ZIP = [0x50, 0x4b, 0x03, 0x04];
const bytes = (size: number) => {
  const data = new Uint8Array(size);
  data.set(ZIP);
  return data;
};

const chunked = (...chunks: Uint8Array[]) =>
  new ReadableStream<Uint8Array>({
    pull(controller) {
      const next = chunks.shift();
      if (next) controller.enqueue(next);
      else controller.close();
    },
  });

function setup(respond: (signal: AbortSignal) => Response | Promise<Response>, options = {}) {
  const urls: string[] = [];
  const lines: string[] = [];
  let time = 0;
  const limit = createRateLimit({
    max: 10,
    windowMs: 600_000,
    maxActive: 2,
    maxKeys: 100,
    now: () => time,
  });
  const deps: RepoDeps = {
    download: async (url, { signal }) => {
      urls.push(url.href);
      return respond(signal);
    },
    limit,
    now: () => time,
    maxBytes: 100,
    timeoutMs: 1000,
    log: (line) => lines.push(line),
    ...options,
  };
  const advance = (ms: number) => {
    time += ms;
  };
  return { deps, urls, lines, advance };
}

const good = { owner: "o", repo: "r", ref: null };

function post(body: unknown = good, headers: Record<string, string> = {}, signal?: AbortSignal) {
  return new Request("http://glosa.test/api/repo", {
    method: "POST",
    headers: {
      host: "glosa.test",
      origin: "http://glosa.test",
      "content-type": "application/json",
      ...headers,
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
    signal: signal ?? null,
  });
}

const code = async (response: Response) => [response.status, (await response.json()).code];
const zipOf = (size: number) => () => new Response(chunked(bytes(size)));

describe("handleRepo", () => {
  it("streams the zip with download headers", async () => {
    const { deps, urls, lines } = setup(zipOf(10));
    const response = await handleRepo(post(), deps);

    expect(response.status).toBe(200);
    expect(Object.fromEntries(response.headers)).toEqual({
      "content-type": "application/octet-stream",
      "content-disposition": "attachment",
      "x-content-type-options": "nosniff",
      "cache-control": "no-store",
    });
    expect((await response.arrayBuffer()).byteLength).toBe(10);
    expect(urls).toEqual(["https://codeload.github.com/o/r/zip/HEAD"]);
    expect(lines).toEqual(["repo code=ok ms=0"]);
  });

  it.each([
    ["feature/login", "feature/login"],
    ["v1.0", "v1.0"],
    ["a#b%2e", "a%23b%252e"],
  ])("encodes the ref %s", async (ref, encoded) => {
    const { deps, urls } = setup(zipOf(10));
    await handleRepo(post({ ...good, ref }), deps);
    expect(urls).toEqual([`https://codeload.github.com/o/r/zip/${encoded}`]);
  });

  it.each([
    ["..", "r"],
    ["%2e%2e", "r"],
    ["a/b", "r"],
    ["a@b", "r"],
    ["a:80", "r"],
    ["a\u0000", "r"],
    ["a".repeat(200), "r"],
    ["o", ".."],
    ["o", "."],
  ])("rejects owner %j and repo %j without going out", async (owner, repo) => {
    const { deps, urls } = setup(zipOf(10));
    expect(await code(await handleRepo(post({ owner, repo, ref: null }), deps))).toEqual([
      400,
      "invalid-request",
    ]);
    expect(urls).toEqual([]);
  });

  it.each([
    "no es json",
    "null",
    "[]",
    { owner: "o", repo: "r" },
    { ...good, ref: 1 },
    { ...good, ref: ".." },
    { ...good, host: "evil.com" },
    `${JSON.stringify(good)}${" ".repeat(2048)}`,
  ])("rejects the body %j", async (body) => {
    const { deps, urls } = setup(zipOf(10));
    expect((await handleRepo(post(body), deps)).status).toBe(400);
    expect(urls).toEqual([]);
  });

  it.each([
    { origin: "http://evil.test" },
    { origin: "https://glosa.test" },
    { origin: "null" },
    { "sec-fetch-site": "cross-site" },
    { "sec-fetch-site": "none" },
  ] as Record<string, string>[])("forbids %j", async (headers) => {
    const { deps, urls } = setup(zipOf(10));
    expect(await code(await handleRepo(post(good, headers), deps))).toEqual([403, "forbidden"]);
    expect(urls).toEqual([]);
  });

  it.each([
    ["404", () => new Response("Not Found", { status: 404 }), 404, "not-found"],
    ["500", () => new Response("x", { status: 500 }), 502, "unavailable"],
    ["HTML", () => new Response("<html></html>"), 502, "unavailable"],
    ["empty", () => new Response(chunked()), 502, "unavailable"],
    ["redirect", () => Promise.reject(new TypeError("redirect to secret")), 502, "unavailable"],
    [
      "declared too large",
      () => new Response(chunked(bytes(4)), { headers: { "content-length": "101" } }),
      413,
      "too-large",
    ],
  ])("answers a closed code to %s", async (_, respond, status, expected) => {
    const { deps, lines } = setup(respond);
    const response = await handleRepo(post(), deps);
    expect(await response.text()).toBe(JSON.stringify({ code: expected }));
    expect(response.status).toBe(status);
    expect(lines).toEqual([`repo code=${expected} ms=0`]);
  });

  it("accepts exactly the limit and cuts one byte later", async () => {
    const { deps } = setup(zipOf(100));
    expect((await (await handleRepo(post(), deps)).arrayBuffer()).byteLength).toBe(100);

    const over = setup(() => new Response(chunked(bytes(100), new Uint8Array(1))));
    const response = await handleRepo(post(), over.deps);
    expect(response.status).toBe(200);
    await expect(response.arrayBuffer()).rejects.toThrow();
    expect(over.lines).toEqual(["repo code=too-large ms=0"]);
  });

  it("checks the zip signature across small chunks", async () => {
    const { deps } = setup(() => new Response(chunked(...ZIP.map((byte) => Uint8Array.of(byte)))));
    expect((await (await handleRepo(post(), deps)).arrayBuffer()).byteLength).toBe(4);
  });

  const hanging = (first?: Uint8Array) => (signal: AbortSignal) =>
    new Response(
      new ReadableStream({
        start(controller) {
          if (first) controller.enqueue(first);
          signal.addEventListener("abort", () => controller.error(signal.reason));
        },
      }),
    );

  it("times out before and after answering", async () => {
    const before = setup(hanging(), { timeoutMs: 20 });
    expect(await code(await handleRepo(post(), before.deps))).toEqual([504, "timeout"]);

    const after = setup(hanging(bytes(10)), { timeoutMs: 20 });
    const response = await handleRepo(post(), after.deps);
    await expect(response.arrayBuffer()).rejects.toThrow();
    expect(after.lines).toEqual(["repo code=timeout ms=0"]);
  });

  it.each(["signal", "stream"])("cuts the download when the visitor leaves (%s)", async (how) => {
    let upstream: AbortSignal | undefined;
    const { deps, lines } = setup((signal) => {
      upstream = signal;
      return hanging(bytes(10))(signal);
    });
    const visitor = new AbortController();
    const response = await handleRepo(post(good, {}, visitor.signal), deps);
    if (how === "signal") visitor.abort();
    else await response.body?.cancel();
    await vi.waitFor(() => expect(upstream?.aborted).toBe(true));
    expect(lines).toEqual(["repo code=cancelled ms=0"]);
  });

  it("limits two at once and ten every ten minutes per address", async () => {
    const { deps, advance } = setup(zipOf(10));
    const from = (ip: string) => handleRepo(post(good, { "x-forwarded-for": ip }), deps);

    const open = [await from("1.1.1.1"), await from("1.1.1.1, 9.9.9.9")];
    const third = await from("1.1.1.1");
    expect(third.status).toBe(429);
    expect(third.headers.get("retry-after")).toBe("5");
    expect((await from("2.2.2.2")).status).toBe(200);
    for (const response of open) await response.arrayBuffer();

    for (let index = 0; index < 8; index += 1) await (await from("1.1.1.1")).arrayBuffer();
    const eleventh = await from("1.1.1.1");
    expect(await code(eleventh)).toEqual([429, "rate-limited"]);
    expect(eleventh.headers.get("retry-after")).toBe("600");

    advance(600_000);
    expect((await from("1.1.1.1")).status).toBe(200);
  });

  it("never lets the limiter grow past its cap", () => {
    const limit = createRateLimit({
      max: 1,
      windowMs: 1000,
      maxActive: 1,
      maxKeys: 3,
      now: () => 0,
    });
    for (let index = 0; index < 20; index += 1) {
      const admission = limit.acquire(String(index));
      if (admission.ok) admission.release();
    }
    expect(limit.size()).toBe(3);
  });

  it("forgets expired addresses, once per window at most", () => {
    let time = 0;
    const limit = createRateLimit({
      max: 1,
      windowMs: 1000,
      maxActive: 1,
      maxKeys: 100,
      now: () => time,
    });
    const visit = (key: string) => {
      const admission = limit.acquire(key);
      if (admission.ok) admission.release();
    };
    for (const key of ["a", "b", "c"]) visit(key);
    time = 999;
    visit("d");
    expect(limit.size()).toBe(4);
    time = 1000;
    visit("e");
    // Fuera las tres primeras; `d` sigue en su ventana.
    expect(limit.size()).toBe(2);
  });

  it("logs no names or addresses", async () => {
    const { deps, lines } = setup(() => Promise.reject(new Error("secreto/proyecto")));
    await handleRepo(
      post({ owner: "secreto", repo: "proyecto", ref: null }, { "x-forwarded-for": "3.3.3.3" }),
      deps,
    );
    expect(lines.join()).not.toMatch(/secreto|proyecto|3\.3/);
  });
});

describe("outbound", () => {
  const options = { timeoutMs: 1000, signal: new AbortController().signal };

  it.each([
    "http://codeload.github.com/x",
    "https://codeload.github.com.evil.com/x",
    "https://codeload.github.com:8443/x",
    "https://a@codeload.github.com/x",
    "https://127.0.0.1/x",
  ])("blocks %s", async (url) => {
    const spy = vi.spyOn(globalThis, "fetch");
    await expect(outbound(new URL(url), options)).rejects.toThrow("outbound-blocked");
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it("goes out without redirects or credentials", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("ok"));
    await outbound(new URL("https://codeload.github.com/o/r/zip/HEAD"), options);
    expect(spy.mock.calls[0]?.[1]).toMatchObject({ redirect: "error", credentials: "omit" });
    expect(spy.mock.calls[0]?.[1]).not.toHaveProperty("headers");
    spy.mockRestore();
  });

  it("is the only place of the server that goes out", () => {
    const root = fileURLToPath(new URL("../src/", import.meta.url));
    const files = ["server", "app/api"].flatMap((folder) =>
      readdirSync(`${root}${folder}`, { recursive: true, encoding: "utf8" })
        .filter((path) => /\.tsx?$/.test(path))
        .map((path) => `${folder}/${path.replaceAll("\\", "/")}`),
    );
    expect(files).toContain("app/api/repo/route.ts");
    const calls = /(?<![-\w])fetch\b|node:(http|https|http2|net|tls)\b/;
    expect(files.filter((path) => calls.test(readFileSync(`${root}${path}`, "utf8")))).toEqual([
      "server/outbound.ts",
    ]);
  });

  it("only exposes POST", () => {
    expect(Object.keys(route).sort()).toEqual(["OPTIONS", "POST", "maxDuration"]);
    expect(route.OPTIONS().status).toBe(405);
  });
});
