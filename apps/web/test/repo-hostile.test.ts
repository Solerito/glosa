import * as fc from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isRef, parseRepoAddress } from "../src/input/github";
import { createRateLimit } from "../src/server/rate-limit";
import { archiveUrl, handleRepo, type RepoDeps } from "../src/server/repo";

const ZIP = [0x50, 0x4b, 0x03, 0x04];
const MB = 1024 * 1024;
const zipBytes = (size: number) => {
  const data = new Uint8Array(size);
  data.set(ZIP.slice(0, size));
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

function setup(
  respond: (signal: AbortSignal) => Response | Promise<Response> = () =>
    new Response(chunked(zipBytes(10))),
  options: Partial<RepoDeps> = {},
) {
  const urls: URL[] = [];
  const lines: string[] = [];
  const limit = createRateLimit({
    max: 1000,
    windowMs: 600_000,
    maxActive: 2,
    maxKeys: 100,
    now: () => 0,
  });
  const deps: RepoDeps = {
    download: async (url, { signal }) => {
      urls.push(url);
      return respond(signal);
    },
    limit,
    now: () => 0,
    maxBytes: 100,
    timeoutMs: 1000,
    log: (line) => lines.push(line),
    ...options,
  };
  return { deps, urls, lines };
}

const good = { owner: "o", repo: "r", ref: null };
const BASE = {
  host: "glosa.test",
  origin: "http://glosa.test",
  "content-type": "application/json",
};
function post(
  body: BodyInit = JSON.stringify(good),
  headers: Record<string, string | null> = {},
  signal?: AbortSignal,
) {
  const all = new Headers(BASE);
  for (const [name, value] of Object.entries(headers)) {
    if (value === null) all.delete(name);
    else all.set(name, value);
  }
  return new Request("http://glosa.test/api/repo", {
    method: "POST",
    headers: all,
    body,
    signal: signal ?? null,
    duplex: "half",
  } as RequestInit);
}

/** Trozos que suelen romper una URL, mezclados con texto cualquiera. */
const hostile = fc
  .array(
    fc.oneof(
      fc.constantFrom(
        ..."abcZ019-_.".split(""),
        "..",
        "/",
        "\\",
        "@",
        ":",
        "#",
        "?",
        "%",
        "%2f",
        "%2e",
        ".git",
        "\u0000",
        "\t",
        " ",
        "\u2215",
        "\uff0f",
        "\ud800",
        "evil.com",
      ),
      fc.string({ unit: "binary", maxLength: 3 }),
    ),
    { maxLength: 8 },
  )
  .map((parts) => parts.join(""));

describe("URL final", () => {
  it("R9: nada de lo recibido cambia esquema, host, puerto ni forma de la ruta", async () => {
    let went = 0;
    await fc.assert(
      fc.asyncProperty(
        fc.oneof(fc.constant("o"), hostile),
        fc.oneof(fc.constant("r"), hostile),
        fc.oneof(fc.constant(null), hostile),
        async (owner, repo, ref) => {
          const { deps, urls } = setup();
          const response = await handleRepo(post(JSON.stringify({ owner, repo, ref })), deps);
          if (urls.length === 0) {
            expect(response.status).toBe(400);
            return;
          }
          went += 1;
          await response.arrayBuffer();
          const url = urls[0] as URL;
          expect([url.protocol, url.hostname, url.port]).toEqual([
            "https:",
            "codeload.github.com",
            "",
          ]);
          expect(url.username + url.password + url.search + url.hash).toBe("");
          const [, first, second, third, ...rest] = url.pathname.split("/");
          expect([first, second, third].map((part) => decodeURIComponent(part ?? ""))).toEqual([
            owner,
            repo,
            "zip",
          ]);
          expect(rest.map(decodeURIComponent)).toEqual((ref ?? "HEAD").split("/"));
        },
      ),
      { numRuns: 1500 },
    );
    // Que la propiedad no pase por rechazarlo todo.
    expect(went).toBeGreaterThan(50);
  });

  it("R9: con cualquier rama válida, la ruta se descodifica a la misma rama", async () => {
    await fc.assert(
      fc.property(fc.string({ unit: "binary", minLength: 1 }).filter(isRef), (ref) => {
        const url = archiveUrl({ owner: "o", repo: "r", ref });
        expect(url.host).toBe("codeload.github.com");
        expect(url.pathname.split("/").slice(4).map(decodeURIComponent).join("/")).toBe(ref);
      }),
      { numRuns: 500 },
    );
  });
});

describe("cuerpo", () => {
  it.each([
    '{"owner":"o","repo":"r","ref":null,"__proto__":{"a":1}}',
    '{"owner":"o","repo":"r","ref":null,"constructor":1}',
    '{"__proto__":{"owner":"o","repo":"r","ref":null}}',
    '{"owner":["o"],"repo":"r","ref":null}',
    '{"owner":{"toString":"o"},"repo":"r","ref":null}',
    '{"owner":"o","repo":"r","ref":false}',
    '{"owner":"o","repo":"r","ref":""}',
    '{"owner":"ｏ","repo":"r","ref":null}',
    '{"owner":"o","repo":"r\\u0000","ref":null}',
    '{"owner":"o","repo":"r","owner":"..","ref":null}',
    `{"owner":${"[".repeat(1000)}`,
    "",
  ])("R7: rechaza %s", async (body) => {
    const { deps, urls } = setup();
    expect((await handleRepo(post(body), deps)).status).toBe(400);
    expect(urls).toEqual([]);
  });

  it.each([null, "text/plain", "application/x-www-form-urlencoded", "application/jsonp"])(
    "R7: rechaza Content-Type %s",
    async (type) => {
      const { deps, urls } = setup();
      const response = await handleRepo(post(undefined, { "content-type": type }), deps);
      expect(response.status).toBe(400);
      expect(urls).toEqual([]);
    },
  );

  it("R7: 2048 bytes valen y 2049 no, a trozos y con Content-Length mentiroso", async () => {
    const json = JSON.stringify(good);
    for (const [size, status] of [
      [2048, 200],
      [2049, 400],
    ] as const) {
      const bytes = new TextEncoder().encode(json.padEnd(size, " "));
      const stream = chunked(bytes.slice(0, 100), bytes.slice(100));
      const { deps } = setup();
      const response = await handleRepo(post(stream, { "content-length": "10" }), deps);
      expect(response.status, String(size)).toBe(status);
    }
  });

  it("R7: un cuerpo sin fin se corta sin leerlo entero", async () => {
    let pulls = 0;
    const endless = new ReadableStream({
      pull(controller) {
        pulls += 1;
        controller.enqueue(new Uint8Array(512).fill(32));
      },
    });
    const { deps } = setup();
    expect((await handleRepo(post(endless), deps)).status).toBe(400);
    expect(pulls).toBeLessThan(10);
  });

  it("R10: un cuerpo que no llega no deja la petición colgada pasado el corte", async () => {
    const stuck = new ReadableStream({ pull: () => new Promise<void>(() => {}) });
    const { deps } = setup(undefined, { timeoutMs: 20 });
    const outcome = await Promise.race([
      handleRepo(post(stuck), deps).then((response) => response.status),
      new Promise((resolve) => setTimeout(() => resolve("colgada"), 500)),
    ]);
    expect(outcome).not.toBe("colgada");
  });
});

describe("mismo origen", () => {
  it.each([
    [{ origin: null }, 403],
    [{ origin: "null" }, 403],
    [{ origin: "" }, 403],
    [{ origin: "http://glosa.test:81" }, 403],
    [{ origin: "http://a.glosa.test" }, 403],
    [{ origin: "http://glosa.test.evil.com" }, 403],
    [{ origin: "HTTP://GLOSA.TEST" }, 403],
    [{ origin: "http://glosa.test/" }, 403],
    [{ host: null }, 403],
    [{ "sec-fetch-site": "same-origin" }, 200],
    [{ "sec-fetch-site": "same-site" }, 403],
    [{ "sec-fetch-site": "cross-site" }, 403],
    [{ "sec-fetch-site": "none" }, 403],
    [{ "sec-fetch-site": "" }, 403],
    [{ "sec-fetch-site": "same-origin", origin: null }, 403],
    [{ "x-forwarded-proto": "https" }, 403],
    [{ "x-forwarded-proto": "https", origin: "https://glosa.test" }, 200],
  ] as [Record<string, string | null>, number][])("R8: %j da %i", async (headers, status) => {
    const { deps, urls } = setup();
    expect((await handleRepo(post(undefined, headers), deps)).status).toBe(status);
    expect(urls.length).toBe(status === 200 ? 1 : 0);
  });
});

describe("streaming", () => {
  const megas = (extra: number) => () =>
    new Response(
      chunked(
        zipBytes(MB),
        ...Array.from({ length: 39 }, () => new Uint8Array(MB)),
        ...(extra ? [new Uint8Array(extra)] : []),
      ),
      { headers: { "content-length": "10" } },
    );

  it("R10: 40 MB justos pasan y un byte más se corta, mienta lo que mienta la cabecera", async () => {
    const limit = { maxBytes: 40 * MB };
    const exact = await handleRepo(post(), setup(megas(0), limit).deps);
    expect((await exact.arrayBuffer()).byteLength).toBe(40 * MB);
    const over = await handleRepo(post(), setup(megas(1), limit).deps);
    await expect(over.arrayBuffer()).rejects.toThrow();
  });

  it.each([
    ["de un byte y el resto", [zipBytes(10).slice(0, 1), zipBytes(10).slice(1)], 10],
    ["vacío por delante", [new Uint8Array(0), zipBytes(4)], 4],
    ["zip sin entradas", [Uint8Array.of(0x50, 0x4b, 5, 6, ...new Array(18).fill(0))], 22],
  ] as [string, Uint8Array[], number][])(
    "R11: acepta un primer trozo %s",
    async (_, list, size) => {
      const { deps } = setup(() => new Response(chunked(...list)));
      const response = await handleRepo(post(), deps);
      expect(response.status).toBe(200);
      expect((await response.arrayBuffer()).byteLength).toBe(size);
    },
  );

  it.each([[[0x50]], [[0x50, 0x4b, 3]], [[0x50, 0x4b, 7, 8]], [[0x50, 0x4b, 3, 6]]])(
    "R11: no manda nada si empieza por %j",
    async (start) => {
      const { deps } = setup(() => new Response(chunked(Uint8Array.from(start))));
      expect((await handleRepo(post(), deps)).status).toBe(502);
    },
  );

  it("R11: solo pide a GitHub lo que el navegador lee", async () => {
    let pulls = 0;
    const source = () =>
      new Response(
        new ReadableStream(
          {
            pull(controller) {
              pulls += 1;
              controller.enqueue(zipBytes(4));
            },
          },
          { highWaterMark: 0 },
        ),
      );
    const { deps } = setup(source, { maxBytes: MB });
    const response = await handleRepo(post(), deps);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(pulls).toBeLessThanOrEqual(2);
    await response.body?.cancel();
  });

  afterEach(() => vi.useRealTimers());

  it("R10: corta a los 60 s y no antes", async () => {
    vi.useFakeTimers();
    const silent = (signal: AbortSignal) =>
      new Response(
        new ReadableStream({
          start(controller) {
            signal.addEventListener("abort", () => controller.error(signal.reason));
          },
        }),
      );
    const { deps, lines } = setup(silent, { timeoutMs: 60_000 });
    let status = 0;
    const done = handleRepo(post(), deps).then((response) => {
      status = response.status;
    });
    await vi.advanceTimersByTimeAsync(59_999);
    expect(status).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    await done;
    expect(status).toBe(504);
    expect(lines).toEqual(["repo code=timeout ms=0"]);
  });
});

describe("límite", () => {
  it("R13: de diez simultáneas entran exactamente dos", async () => {
    const { deps, urls } = setup();
    const responses = await Promise.all(Array.from({ length: 10 }, () => handleRepo(post(), deps)));
    expect(responses.map((response) => response.status).filter((s) => s === 200)).toHaveLength(2);
    expect(urls).toHaveLength(2);
    for (const response of responses) await response.body?.cancel().catch(() => {});
  });

  const endings: [string, () => Response | Promise<Response>][] = [
    ["404", () => new Response("", { status: 404 })],
    ["rechazo", () => Promise.reject(new Error("x"))],
    ["no es zip", () => new Response("<html>")],
    ["sin cuerpo", () => new Response(null)],
    ["declarado grande", () => new Response("x", { headers: { "content-length": "999" } })],
    ["primer trozo enorme", () => new Response(chunked(zipBytes(101)))],
    ["se pasa a mitad", () => new Response(chunked(zipBytes(4), new Uint8Array(200)))],
    [
      "se rompe a mitad",
      () => {
        let sent = false;
        return new Response(
          new ReadableStream({
            pull(controller) {
              if (sent) controller.error(new Error("x"));
              else controller.enqueue(zipBytes(4));
              sent = true;
            },
          }),
        );
      },
    ],
    ["acaba bien", () => new Response(chunked(zipBytes(4)))],
  ];

  it.each(endings)("R13: libera la plaza cuando %s", async (_, respond) => {
    const { deps, lines } = setup(respond);
    for (let index = 0; index < 6; index += 1) {
      const response = await handleRepo(post(), deps);
      expect(response.status).not.toBe(429);
      await response.arrayBuffer().catch(() => {});
    }
    expect(lines).toHaveLength(6);
  });

  it("R13: libera la plaza si el visitante se va mientras GitHub no contesta", async () => {
    const { deps } = setup(
      (signal) =>
        new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason))),
    );
    for (let index = 0; index < 4; index += 1) {
      const visitor = new AbortController();
      const pending = handleRepo(post(undefined, {}, visitor.signal), deps);
      setTimeout(() => visitor.abort(), 5);
      expect((await pending).status).not.toBe(429);
    }
  });

  it("R13: con el cupo gastado y dos en curso, Retry-After dice cuánto falta de verdad", () => {
    const limit = createRateLimit({
      max: 2,
      windowMs: 600_000,
      maxActive: 2,
      maxKeys: 10,
      now: () => 0,
    });
    limit.acquire("a");
    limit.acquire("a");
    expect(limit.acquire("a")).toEqual({ ok: false, retryAfter: 600 });
  });

  it("R13: no crece con miles de direcciones", () => {
    const limit = createRateLimit({
      max: 10,
      windowMs: 600_000,
      maxActive: 2,
      maxKeys: 5000,
      now: () => 0,
    });
    for (let index = 0; index < 8000; index += 1) {
      const admission = limit.acquire(`ip-${index}`);
      if (admission.ok) admission.release();
    }
    expect(limit.size()).toBe(5000);
  });
});

describe("privacidad", () => {
  const secret = { owner: "marcaduena", repo: "marcarepo", ref: "marcarama" };
  const leak = () => new Error(`marcaduena/marcarepo@marcarama 7.7.7.7`);

  it.each([
    ["download lanza", () => Promise.reject(leak())],
    [
      "el flujo lanza antes",
      () => new Response(new ReadableStream({ pull: (c) => c.error(leak()) })),
    ],
    [
      "el flujo lanza a mitad",
      () => {
        let sent = false;
        return new Response(
          new ReadableStream({
            pull(controller) {
              if (sent) controller.error(leak());
              else controller.enqueue(zipBytes(4));
              sent = true;
            },
          }),
        );
      },
    ],
  ] as [string, () => Response | Promise<Response>][])(
    "R12: ni registros ni respuesta llevan nombres ni IP cuando %s",
    async (_, respond) => {
      const spies = (["log", "info", "warn", "error", "debug"] as const).map((name) =>
        vi.spyOn(console, name).mockImplementation(() => {}),
      );
      const { deps, lines } = setup(respond);
      const response = await handleRepo(
        post(JSON.stringify(secret), { "x-forwarded-for": "7.7.7.7" }),
        deps,
      );
      const said = await response.text().catch((error: unknown) => String(error));
      const all = JSON.stringify([
        lines,
        said,
        [...response.headers],
        spies.map((s) => s.mock.calls),
      ]);
      expect(all).not.toMatch(/marca|7\.7/);
      expect(lines).toHaveLength(1);
      for (const spy of spies) spy.mockRestore();
    },
  );
});

describe("direcciones", () => {
  const owner = fc.stringMatching(/^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/);
  const name = fc
    .stringMatching(/^[A-Za-z0-9._-]{1,100}$/)
    .filter((n) => n !== "." && n !== ".." && !/\.git$/i.test(n));

  it("R1: todas las formas admitidas dan el mismo dueño y repositorio", async () => {
    await fc.assert(
      fc.property(
        owner,
        name,
        fc.constantFrom("", "https://", "https://www.", "www.", "HTTPS://"),
        fc.constantFrom("", ".git"),
        fc.constantFrom("", "/", "?a=b", "#x", "/?tab=1#y"),
        (o, r, prefix, git, end) => {
          const expected = { owner: o, repo: r, ref: null };
          expect(parseRepoAddress(`${prefix}github.com/${o}/${r}${git}${end}`)).toEqual(expected);
          expect(parseRepoAddress(`git@github.com:${o}/${r}${git}`)).toEqual(expected);
          expect(parseRepoAddress(`${o}/${r}`)).toEqual(expected);
        },
      ),
    );
  });

  it("R2: la rama de /tree/ se recupera tal cual, con barras", async () => {
    await fc.assert(
      fc.property(fc.string({ unit: "grapheme", minLength: 1 }).filter(isRef), (ref) => {
        const path = ref.split("/").map(encodeURIComponent).join("/");
        expect(parseRepoAddress(`https://github.com/o/r/tree/${path}`)?.ref).toBe(ref);
      }),
      { numRuns: 500 },
    );
  });
});
