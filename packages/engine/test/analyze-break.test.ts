// Intentos de romper `analyzeProject` (R1 a R12 y R24 de la 1.6).
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import {
  type AnalyzeRequest,
  analyzeProject,
  type CodeParser,
  languageAdapters,
  openInput,
  readStoredProject,
} from "../src";
import { GrammarLoadError } from "../src/parsing/grammar-loader";
import { RuntimeCrashedError, RuntimeLoadError } from "../src/parsing/runtime";
import { analyze, open, parser, projectOf, request } from "./analyze-helpers";
import { pages } from "./export-helpers";

const FILES = {
  "a.ts": "export function a() {}\n",
  "b.ts": "export function b() { a(); }\n",
  "c.tsx": "export const C = () => <p/>;\n",
  "package.json": "{}",
};

/** Falla como se le diga: al cargar la gramática (texto vacío) o al analizar. */
function faulty(when: "load" | "file", what: () => unknown): CodeParser {
  return {
    async parse(req, use) {
      if ((when === "load") === (req.source === "")) {
        const out = what();
        if (out instanceof Error) throw out;
        return out as never;
      }
      return parser.parse(req, use);
    },
  };
}

const run = async (rest: Partial<AnalyzeRequest>, files: Record<string, string> = FILES) =>
  analyzeProject(request(await open(files), rest));

const readable = (result: Awaited<ReturnType<typeof run>>) => {
  const project = projectOf(result);
  expect(readStoredProject(JSON.parse(JSON.stringify(project))).ok).toBe(true);
  return project;
};

describe("analyzeProject, fallos", () => {
  it.each([
    ["timeout", { status: "timeout" }, "timeout"],
    ["adaptador", new Error("x"), "adapter-failure"],
    ["gramática", new GrammarLoadError("typescript", new Error("x")), "grammar-unavailable"],
  ])("R3: todos los archivos fallan por %s y el proyecto se lee", async (_, out, reason) => {
    const project = readable(await run({ parser: faulty("file", () => out) }));
    expect(project.model.modules).toEqual([]);
    const statuses = project.model.files.filter((f) => f.role === "source").map((f) => f.status);
    expect(statuses).toEqual(Array(3).fill({ kind: "failed", reason }));
  });

  it("R9: runtime que no carga o se rompe, en la carga y en un archivo", async () => {
    for (const when of ["load", "file"] as const) {
      expect(await run({ parser: faulty(when, () => new RuntimeLoadError(null)) })).toMatchObject({
        status: "failed",
        code: "runtime-unavailable",
      });
      expect(
        await run({ parser: faulty(when, () => new RuntimeCrashedError(null)) }),
      ).toMatchObject({
        status: "crashed",
      });
    }
    expect(await run({ parser: faulty("file", () => ({ status: "crashed", cause: 1 })) })).toEqual({
      status: "crashed",
      path: "a.ts",
    });
  });

  it("R9: una gramática que se cuelga o falla al cargar solo afecta a los suyos", async () => {
    for (const out of [{ status: "timeout" }, new Error("x")]) {
      const only: CodeParser = {
        async parse(req, use) {
          if (req.source === "" && req.grammar === "tsx") {
            if (out instanceof Error) throw out;
            return out as never;
          }
          return parser.parse(req, use);
        },
      };
      const project = readable(await run({ parser: only }));
      expect(project.model.modules.map((m) => m.path)).toEqual(["a.ts", "b.ts"]);
    }
  });

  it("R3: un hash u onProgress que rechazan hacen rechazar, sin colgarse", async () => {
    await expect(run({ hash: () => Promise.reject(new Error("hash")) })).rejects.toThrow("hash");
    await expect(
      run({
        onProgress: () => {
          throw new Error("aviso");
        },
      }),
    ).rejects.toThrow("aviso");
  });

  it.each(["read", "load", "parse", "link", "generate"])("R7: cancelar en %s", async (phase) => {
    const signal = { aborted: false };
    const after: string[] = [];
    const result = await run({
      signal,
      onProgress: (p) => {
        if (signal.aborted) after.push(p.phase);
        if (p.phase === phase) signal.aborted = true;
      },
    });
    expect(result).toEqual({ status: "cancelled" });
    expect(after).toEqual([]);
  });

  it("R6: done no baja dentro de una fase ni pasa de total", async () => {
    const last = new Map<string, number>();
    await run({
      onProgress: ({ phase, done, total }) => {
        expect(done).toBeGreaterThanOrEqual(last.get(phase) ?? 0);
        expect(done).toBeLessThanOrEqual(total);
        last.set(phase, done);
      },
    });
    expect([...last.keys()].sort()).toEqual(["generate", "link", "load", "parse", "read"]);
  });

  it("R8: a los 120 s justos no lee nada más; a 119 999 ms sí", async () => {
    for (const [elapsed, skipped] of [
      [119_999, 0],
      [120_000, 4],
    ] as const) {
      let calls = 0;
      const project = readable(await run({ now: () => (calls++ === 0 ? 0 : elapsed) }));
      const limited = project.model.files.filter((f) => f.status.kind === "skipped");
      expect(limited.length).toBe(skipped);
    }
  });

  it("R9: pasado el tope de tiempo, lo de avoid sigue como failed", async () => {
    let calls = 0;
    const project = readable(
      await run({
        now: () => (calls++ === 0 ? 0 : 200_000),
        avoid: { files: [{ path: "b.ts", reason: "crashed" }], grammars: [] },
      }),
    );
    expect(project.model.files.find((f) => f.path === "b.ts")?.status).toEqual({
      kind: "failed",
      reason: "crashed",
    });
  });

  it("R11: montajes y prefijos de las pruebas no cambian las rutas del proyecto", async () => {
    const project = await analyze({
      "routes.ts": [
        'import { Router } from "express";',
        "export const router = Router();",
        'router.get("/x", () => {});',
      ].join("\n"),
      "routes.test.ts": [
        'import express from "express";',
        'import { router } from "./routes";',
        "const app = express();",
        'app.use("/solo-prueba", router);',
        'app.get("/de-prueba", () => {});',
      ].join("\n"),
    });
    expect(project.model.endpoints.map((e) => e.path)).toEqual(["/x"]);
  });

  it("R12: el orden de las entradas del zip no cambia los bytes", async () => {
    const files: [string, string][] = [
      ["p/z.ts", 'import { a } from "./a";\nexport const z = () => a();'],
      ["p/a.ts", "export function a() {}"],
      ["p/A.ts", "export function A() {}"],
      ["p/ñ/é.ts", "export class É {}"],
      ["p/package.json", "{}"],
      ["p/roto.ts", "class {{{"],
    ];
    const build = async (order: [string, string][]) => {
      const bytes = zipSync(Object.fromEntries(order.map(([n, t]) => [n, strToU8(t)])), {
        mtime: new Date(2001, 0, 1),
      });
      const opened = await openInput(
        {
          kind: "zip",
          origin: { kind: "zip", fileName: "p.zip" },
          data: new Blob([bytes]),
        },
        languageAdapters,
      );
      if (!opened.ok) throw new Error(opened.code);
      return JSON.stringify(projectOf(await analyzeProject(request(opened.project))));
    };
    const first = await build(files);
    expect(await build([...files].reverse())).toBe(first);
    expect(await build([...files.slice(3), ...files.slice(0, 3)])).toBe(first);
  });
});

// Claves falsas, montadas por trozos.
const BODY = "Zq8Rt3Lm9Kv2Xp7Wd4Hs6Bn1Cj5Fg0TyUaEe";
const TOKEN = ["gh", "p_", BODY.slice(0, 36)].join("");
const LEAK = BODY.slice(4, 30);

describe("R10: el centinela no llega al modelo ni al Markdown", () => {
  const source = [
    `/** @fileoverview módulo ${TOKEN} */`,
    `import x from "https://u:${TOKEN}@host.test/lib";`,
    `import express from "express";`,
    `import "${TOKEN}";`,
    "const app = express();",
    `app.get("/k/${TOKEN}", function h() {});`,
    "/**",
    ` * Resumen ${TOKEN}`,
    " *",
    ` * Más ${TOKEN}`,
    ` * @param a - ${TOKEN}`,
    ` * @returns ${TOKEN}`,
    ` * @throws {Error} ${TOKEN}`,
    ` * @deprecated ${TOKEN}`,
    ` * @example call("${TOKEN}")`,
    ` * @custom ${TOKEN}`,
    " */",
    `@dec("${TOKEN}")`,
    `export class K<T = "${TOKEN}"> extends x.Base {`,
    `  f: "${TOKEN}" = "${TOKEN}";`,
    `  m(a = "${TOKEN}", { b = "${TOKEN}" } = {}): "${TOKEN}" {`,
    `    x["${TOKEN}"](); throw new x.${TOKEN}();`,
    "  }",
    `  ["${TOKEN}"]() {}`,
    "}",
    `export enum E { A = "${TOKEN}" }`,
    `export function ${TOKEN}() {}`,
    `export class S extends ${TOKEN} { g() { ${TOKEN}(); new ${TOKEN}(); } }`,
    `export { K as "${TOKEN}" };`,
    `export * as ns from "${TOKEN}";`,
  ].join("\n");

  it("en ningún campo ni página", async () => {
    const project = await analyze({ "s.ts": source });
    const json = JSON.stringify(project.model);
    const at = json.indexOf(LEAK);
    expect(at < 0 ? "" : json.slice(Math.max(at - 150, 0), at + 40)).toBe("");
    for (const [name, text] of pages(project)) expect(text.includes(LEAK), name).toBe(false);
  });

  it("R10: un nombre de etiqueta con forma de clave", async () => {
    const project = await analyze({ "s.ts": `/** @${TOKEN} */\nexport const a = 1;` });
    expect(JSON.stringify(project.model)).not.toContain(LEAK);
  });

  it("R10: una clave privada con cabeceras y una línea en blanco dentro de un comentario", async () => {
    const line = "MIIEpQIBAAKCAQEA0Zq8Rt3Lm9Kv2Xp7Wd4Hs6Bn1Cj5Fg0TyUaEeZq8Rt3Lm9Kv2";
    const dashes = "-".repeat(5);
    const comment = [
      "/**",
      ` * ${dashes}BEGIN RSA ${"PRIVATE"} KEY${dashes}`,
      " * Proc-Type: 4,ENCRYPTED",
      " * DEK-Info: AES-128-CBC,AB12",
      " *",
      ` * ${line}`,
      ` * ${dashes}END RSA ${"PRIVATE"} KEY${dashes}`,
      " */",
      "export const a = 1;",
    ].join("\n");
    const project = await analyze({ "s.ts": comment });
    expect(JSON.stringify(project.model)).not.toContain(line);
  });
});
