// `analyzeProject`: R1 a R12 y R24 de la 1.6.
import { describe, expect, it } from "vitest";
import {
  type AnalyzeProgress,
  analyzeProject,
  type CodeParser,
  languageAdapters,
  openInput,
  readStoredProject,
  type StoredProject,
} from "../src";
import { GrammarLoadError } from "../src/parsing/grammar-loader";
import { RuntimeLoadError } from "../src/parsing/runtime";
import {
  analyze,
  fixtureFiles,
  fixtureProjects,
  open,
  parser,
  projectOf,
  request,
  sha256,
} from "./analyze-helpers";
import { buildZip } from "./zip-builder";

const statuses = ({ model }: StoredProject) =>
  Object.fromEntries(
    model.files.map(({ path, status }) => [
      path,
      "reason" in status ? `${status.kind} ${status.reason}` : status.kind,
    ]),
  );
const codes = ({ model }: StoredProject) =>
  model.diagnostics.map(({ code, at }) => `${code} ${at?.path ?? ""}`.trim());

/** Falla como se le pida según lo que diga el archivo. */
const faulty: CodeParser = {
  parse(parseRequest, use) {
    const { source } = parseRequest;
    if (source.includes("TIMEOUT")) return Promise.resolve({ status: "timeout" });
    if (source.includes("CRASH")) return Promise.resolve({ status: "crashed", cause: null });
    if (source.includes("THROW")) return Promise.reject(new Error("adaptador roto"));
    return parser.parse(parseRequest, use);
  },
};

const A = "/** Suma. */\nexport function add(a: number, b = 1): number {\n  return a + b;\n}\n";

describe("analyzeProject", () => {
  it.each(fixtureProjects().filter((name) => /^(ts|js|py)/.test(name)))(
    "R1: %s da un proyecto que se puede guardar",
    async (name) => {
      const project = await analyze(fixtureFiles(name));
      expect(readStoredProject(project)).toEqual({ ok: true, project });
    },
  );

  it("R1: sin código compatible no hay proyecto", async () => {
    const input = await open({ "README.md": "# Hola" });
    expect(await analyzeProject(request(input))).toEqual({
      status: "failed",
      code: "no-supported-files",
      params: {},
    });
  });

  it("R2, R4 y R5: estados, hashes, texto y bodyHash", async () => {
    const project = await analyze({
      "a.ts": A,
      "broken.ts": "export function (",
      "package.json": "{}",
      "logo.png": new Uint8Array([0, 1, 2]),
      "bin.ts": new Uint8Array([0, 1, 0, 2]),
    });
    expect(statuses(project)).toEqual({
      "a.ts": "analyzed",
      "bin.ts": "skipped binary",
      "broken.ts": "partial",
      "logo.png": expect.stringContaining("skipped"),
      "package.json": "analyzed",
    });
    expect(project.sources.map(([path]) => path)).toEqual(["a.ts", "broken.ts", "package.json"]);
    const record = project.model.files.find(({ path }) => path === "a.ts");
    expect(record?.hash).toBe(await sha256(new TextEncoder().encode(A)));
    expect(project.model.symbols[0]?.bodyHash).toMatch(/^[0-9a-f]{64}$/);
    expect(project.model.facts.license).toEqual({ status: "missing", lookedIn: ["package.json"] });
    expect(project.model.entities).toEqual([]);
  });

  it("R3 y R9: un archivo que falla no para el resto", async () => {
    const project = await analyze(
      {
        "a.ts": A,
        "t.ts": "// TIMEOUT",
        "x.ts": "// THROW",
        "skip.ts": A,
        "old.js": "export const a = 1;",
      },
      {
        parser: faulty,
        avoid: { files: [{ path: "skip.ts", reason: "crashed" }], grammars: ["javascript"] },
      },
    );
    expect(statuses(project)).toEqual({
      "a.ts": "analyzed",
      "old.js": "failed grammar-unavailable",
      "skip.ts": "failed crashed",
      "t.ts": "failed timeout",
      "x.ts": "failed adapter-failure",
    });
    expect(codes(project)).toEqual([
      "grammar-unavailable old.js",
      "parse-crashed skip.ts",
      "parse-timeout t.ts",
      "adapter-failure x.ts",
    ]);
    expect(project.sources.map(([path]) => path)).not.toContain("skip.ts");
  });

  it("R9: un archivo que rompe el runtime corta con su ruta", async () => {
    const input = await open({ "a.ts": A, "c.ts": "// CRASH", "z.ts": A });
    expect(await analyzeProject(request(input, { parser: faulty }))).toEqual({
      status: "crashed",
      path: "c.ts",
    });
  });

  it("R9: sin runtime falla todo; sin una gramática, solo sus archivos", async () => {
    const input = await open({ "a.ts": A, "b.js": "export const b = 1;" });
    const noRuntime: CodeParser = { parse: () => Promise.reject(new RuntimeLoadError("x")) };
    expect(await analyzeProject(request(input, { parser: noRuntime }))).toEqual({
      status: "failed",
      code: "runtime-unavailable",
      params: {},
    });
    const noJs: CodeParser = {
      parse: (parseRequest, use) =>
        parseRequest.grammar === "javascript"
          ? Promise.reject(new GrammarLoadError("javascript", "x"))
          : parser.parse(parseRequest, use),
    };
    const project = await analyze({ "a.ts": A, "b.js": "export const b = 1;" }, { parser: noJs });
    expect(statuses(project)).toEqual({
      "a.ts": "analyzed",
      "b.js": "failed grammar-unavailable",
    });
  });

  it("R6: avisa por fases y done no baja", async () => {
    const seen: AnalyzeProgress[] = [];
    await analyze(
      { "a.ts": A, "b.js": "export const b = 1;", "package.json": "{}" },
      {
        onProgress: (progress) => seen.push(progress),
      },
    );
    expect([...new Set(seen.map(({ phase }) => phase))].sort()).toEqual([
      "generate",
      "link",
      "load",
      "parse",
      "read",
    ]);
    const last = new Map<string, number>();
    for (const { phase, done, total } of seen) {
      expect(done).toBeGreaterThanOrEqual(last.get(phase) ?? 0);
      expect(done).toBeLessThanOrEqual(total);
      last.set(phase, done);
    }
    expect(seen.filter(({ phase }) => phase === "read").map(({ path }) => path)).toEqual([
      "a.ts",
      "b.js",
      "package.json",
    ]);
    expect(seen.filter(({ phase }) => phase === "load").map(({ grammar }) => grammar)).toEqual([
      "typescript",
      "javascript",
    ]);
  });

  it("R7: al cancelar termina antes del archivo siguiente", async () => {
    const signal = { aborted: false };
    const read: (string | null)[] = [];
    const input = await open({ "a.ts": A, "b.ts": A });
    const result = await analyzeProject(
      request(input, {
        signal,
        onProgress: ({ phase, path }) => {
          if (phase === "read") read.push(path);
          if (phase === "parse") signal.aborted = true;
        },
      }),
    );
    expect(result).toEqual({ status: "cancelled" });
    expect(read).toEqual(["a.ts"]);
  });

  it("R8: pasado el tiempo sigue con lo que tenga", async () => {
    let time = 0;
    const project = await analyze(
      { "a.ts": A, "b.ts": A, "c.ts": A },
      {
        now: () => time,
        limits: { totalTimeMs: 100 },
        onProgress: ({ phase }) => {
          if (phase === "parse") time = 100;
        },
      },
    );
    expect(statuses(project)).toEqual({
      "a.ts": "analyzed",
      "b.ts": "skipped limit",
      "c.ts": "skipped limit",
    });
    expect(project.model.diagnostics).toEqual([
      { severity: "warning", code: "limit-reached", params: { limit: "total-time" }, at: null },
    ]);
  });

  it("R10: ninguna clave en el modelo, y el texto tal cual", async () => {
    // Por trozos: así este archivo no lleva ninguna clave.
    const key = ["ghp", "_", "a1B2c3D4e5".repeat(4)].join("");
    const source = [
      `/** Usa ${key}.`,
      ` * @${key} etiqueta`,
      " */",
      `export const token = "${key}";`,
      "export class C {",
      `  "${key}"() {}`,
      "}",
      `import x from "https://${key}@example.com/x";`,
      `export * from "pkg/${key}";`,
      `app.get("/reset/${key}", (req, res) => {});`,
      `import express from "express";`,
      "const app = express();",
      "",
    ].join("\n");
    const project = await analyze({ "a.ts": source });
    expect(JSON.stringify(project.model)).not.toContain(key);
    expect(project.sources[0]?.[1]).toBe(source);
    const redacted = project.model.diagnostics.filter(({ code }) => code === "secret-redacted");
    expect(redacted).toHaveLength(1);
    expect(redacted[0]?.params.count).toBeGreaterThan(3);
    expect(readStoredProject(project).ok).toBe(true);
  });

  it("R11: los endpoints y montajes de las pruebas no salen", async () => {
    const app = [
      `import express from "express";`,
      `import { router } from "./routes";`,
      "export const app = express();",
      `app.use("/api", router);`,
    ].join("\n");
    const routes = [
      `import express from "express";`,
      "export const router = express.Router();",
      `router.get("/users", (req, res) => {});`,
    ].join("\n");
    const test = [
      `import express from "express";`,
      `import { router } from "./routes";`,
      "const fake = express();",
      `fake.use("/test", router);`,
      `fake.get("/only-test", (req, res) => {});`,
    ].join("\n");
    const project = await analyze({ "app.ts": app, "routes.ts": routes, "app.test.ts": test });
    expect(project.model.endpoints.map(({ path }) => path)).toEqual(["/api/users"]);
  });

  it("R24: un aviso no sale dos veces", async () => {
    const routes = Array.from({ length: 3000 }, (_, i) => `app.get("/r${i}", () => {});`);
    const source = [`import express from "express";`, "const app = express();", ...routes];
    const project = await analyze({ "a.ts": source.join("\n") });
    const limits = project.model.diagnostics.filter(
      ({ code, params }) => code === "limit-reached" && params.limit === "endpoints",
    );
    expect(limits).toHaveLength(1);
  });

  it("3.1: el paquete de Python lo dicen los vecinos, y sale sin claves", async () => {
    const key = ["ghp", "_", "a1B2c3D4e5".repeat(4)].join("");
    const project = await analyze({
      "shop/__init__.py": "",
      "shop/stock.py": "x = 1",
      [`${key}/__init__.py`]: "",
      "loose.py": "y = 1",
    });
    const namespaces = Object.fromEntries(
      project.model.modules.map(({ path, namespace }) => [path, namespace]),
    );
    expect(namespaces["shop/stock.py"]).toBe("shop");
    expect(namespaces["loose.py"]).toBeNull();
    const hidden = project.model.modules.find(({ path }) => path.startsWith(key));
    expect(hidden?.namespace).not.toContain(key);
  });

  it("R12: el orden de las entradas del zip no cambia nada", async () => {
    const entries = Object.entries(fixtureFiles("ts-workspace")).map(([name, data]) => ({
      name,
      data,
    }));
    const run = async (list: typeof entries) => {
      const opened = await openInput(
        {
          kind: "zip",
          origin: { kind: "zip", fileName: "w.zip" },
          data: new Blob([buildZip(list) as Uint8Array<ArrayBuffer>]),
        },
        languageAdapters,
      );
      if (!opened.ok) throw new Error(opened.code);
      return JSON.stringify(projectOf(await analyzeProject(request(opened.project))));
    };
    expect(await run([...entries].reverse())).toBe(await run(entries));
  });
});
