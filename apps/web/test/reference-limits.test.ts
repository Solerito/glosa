/** Límites de la 1.10: datos de la referencia, comentarios, fragmento, líneas de código y enlaces. */
import {
  analyzeProject,
  buildReference,
  createCodeParser,
  languageAdapters,
  openInput,
  type ProjectModel,
  type StoredProject,
} from "@glosa/engine";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { nodeHost } from "../../../packages/engine/test/node-host";
import { readRoute, routeHref } from "../src/navigation/fragment";
import { codeLines, lineStarts, MAX_LINE } from "../src/project/code";
import { parseComment, parseInline } from "../src/project/comment";
import { callersOf, githubUrl, indexReference, uniqueSymbol } from "../src/project/reference";
import { sha256 } from "../src/worker/handler";

async function analyzed(files: Record<string, string>): Promise<StoredProject> {
  const opened = await openInput(
    {
      kind: "files",
      origin: { kind: "github", owner: "o", repo: "r", ref: "main" },
      files: Object.entries(files).map(([path, text]) => ({ path, data: new Blob([text]) })),
      omittedFolders: [],
    },
    languageAdapters,
  );
  if (!opened.ok) throw new Error(opened.code);
  const result = await analyzeProject({
    input: opened.project,
    overrides: [],
    avoid: { files: [], grammars: [] },
    parser: createCodeParser(nodeHost),
    hash: sha256,
    now: () => 0,
    signal: { aborted: false },
    onProgress: () => {},
  });
  if (result.status !== "done") throw new Error(result.status);
  return result.project;
}
const indexed = (project: StoredProject) => indexReference(project, buildReference(project.model));

describe("R10 R11: symbols", () => {
  it("R11: does not say that nobody calls the constructor of an instantiated class", async () => {
    const data = indexed(
      await analyzed({
        "a.ts":
          "export class Caja {\n  constructor() {}\n}\nexport const hacer = () => new Caja();\n",
      }),
    );
    const found = uniqueSymbol(data, "Caja.constructor");
    // La ficha escribe «Nadie la llama en este proyecto» si esto viene vacío.
    const { exact, possible } = found ? callersOf(found) : { exact: [], possible: [] };
    expect(exact.length + possible.length).toBeGreaterThan(0);
  });

  it("R5: counts an overloaded function once, as the module lists it", async () => {
    const data = indexed(
      await analyzed({
        "a.ts":
          "export function f(a: string): void;\nexport function f(a: number): void;\nexport function f(a: unknown) {}\n",
      }),
    );
    const [file] = data.ordered;
    expect(file?.module?.symbols).toHaveLength(1);
    expect(file?.symbols).toBe(1);
  });

  it("R14: resolves {@link} only when the name is of one symbol", async () => {
    const data = indexed(
      await analyzed({
        "a.ts":
          "export class A {\n  m() {}\n}\nexport function solo(x: number): void;\nexport function solo(x: unknown) {}\n",
        "b.ts": "export class B {\n  m() {}\n}\n",
      }),
    );
    expect(uniqueSymbol(data, "m")).toBeNull();
    expect(uniqueSymbol(data, "A.m")).not.toBeNull();
    expect(uniqueSymbol(data, "solo")).not.toBeNull();
    for (const name of ["__proto__", "constructor", "toString", "nada", ""]) {
      expect(uniqueSymbol(data, name)).toBeNull();
    }
  });

  it("R7: keeps a failed module in the index, with its reason", async () => {
    const project = await analyzed({ "src/a.ts": "export const a = 1;\n", "src/b.ts": "x\n" });
    const model: ProjectModel = {
      ...project.model,
      modules: project.model.modules.filter(({ path }) => path !== "src/b.ts"),
      symbols: project.model.symbols.filter(({ moduleId }) => !moduleId.includes("src/b.ts")),
      files: project.model.files.map((file) =>
        file.path === "src/b.ts"
          ? { ...file, status: { kind: "failed", reason: "timeout" } }
          : file,
      ),
    };
    const data = indexed({ ...project, model });
    expect(data.files.get("src/b.ts")).toMatchObject({ failure: "timeout", module: null });
    expect(data.tree.folders[0]?.files.map(({ name }) => name)).toEqual(["a.ts", "b.ts"]);
  });
});

describe("R9: GitHub links", () => {
  const segment = fc
    .string({ unit: "grapheme", minLength: 1, maxLength: 20 })
    .filter((s) => !s.includes("/") && s !== "." && s !== "..");
  const path = fc.array(segment, { minLength: 1, maxLength: 4 }).map((parts) => parts.join("/"));

  it("R9: any branch and path come back from the URL untouched", async () => {
    await fc.assert(
      fc.property(path, path, (ref, file) => {
        const origin = { kind: "github", owner: "o", repo: "r", ref } as const;
        const url = new URL(githubUrl({ origin } as ProjectModel, file, 3, 9) as string);
        expect(url.origin).toBe("https://github.com");
        expect(url.search).toBe("");
        expect(url.hash).toBe("#L3-L9");
        const parts = url.pathname.split("/").slice(4).map(decodeURIComponent);
        expect(parts).toEqual([...ref.split("/"), ...file.split("/")]);
      }),
    );
  });
});

describe("R1: fragment", () => {
  const hostile = fc.oneof(
    fc.string({ unit: "grapheme", minLength: 1, maxLength: 80 }),
    fc
      .array(fc.constantFrom("&", "#", "=", "%", "+", "%2", " ", "__proto__", "/", "?"), {
        minLength: 1,
        maxLength: 30,
      })
      .map((parts) => parts.join("")),
  );

  it("R1: one field never leaks into another", async () => {
    await fc.assert(
      fc.property(hostile, (name) => {
        const href = routeHref({ module: name });
        expect(href).toMatch(/^#[\x21-\x7e]*$/);
        expect(readRoute(href)).toMatchObject({
          module: name,
          symbol: null,
          line: null,
          broken: false,
        });
      }),
    );
  });

  it("R1: rejects lines that are not positive integers", () => {
    for (const line of ["-1", "01", "1.5", " 1", "99999999999", "NaN", ""]) {
      expect(readRoute(`#vista=referencia&linea=${encodeURIComponent(line)}`).broken).toBe(true);
    }
  });
});

describe("R14: hostile comments", () => {
  const time = (text: string) => {
    const start = performance.now();
    parseComment(text);
    return performance.now() - start;
  };

  it("R14: parses a megabyte and a hundred thousand lines without stalling", () => {
    for (const text of [
      "a".repeat(1_000_000),
      "`".repeat(1_000_000),
      "{@link ".repeat(150_000),
      "- a\n".repeat(100_000),
      `- a\n${"  b\n".repeat(100_000)}`,
      `1. a\n${"   1. b\n".repeat(100_000)}`,
      `1. a\n${"\n   b\n".repeat(100_000)}`,
      "  ".repeat(50_000) + "- ".repeat(50_000),
      "```\n".repeat(100_001),
    ]) {
      expect(time(text)).toBeLessThan(2000);
    }
  });

  it("R14: does not backtrack on a list item with line separators", () => {
    expect(time(`- ${" ".repeat(60_000)}x\u2028`)).toBeLessThan(500);
  });

  it("R14: never invents a link target or loses plain text", async () => {
    const pieces = fc
      .array(fc.constantFrom("{@link ", "{@linkcode ", "X", "a.b", "}", "{", "`", " ", "|", "\n"), {
        maxLength: 30,
      })
      .map((list) => list.join(""));
    await fc.assert(
      fc.property(pieces, (text) => {
        parseComment(text);
        const parts = parseInline(text);
        for (const part of parts) {
          if (part.kind === "link") expect(text).toContain(part.target);
          if (part.kind === "text") expect(text).toContain(part.text);
        }
      }),
    );
  });
});

describe("R8: code lines", () => {
  const source = fc
    .array(fc.constantFrom("a", " ", "\n", "\r\n", "🎼", "é", "\u2028", "\ufeff"), {
      maxLength: 60,
    })
    .map((parts) => parts.join(""));
  const token = fc.record({
    start: fc.integer({ min: -5, max: 200 }),
    end: fc.integer({ min: -5, max: 200 }),
    name: fc.constantFrom("keyword", "comment", "x"),
  });

  it("R8: tokens out of range or overlapping never change the text", async () => {
    await fc.assert(
      fc.property(source, fc.array(token, { maxLength: 12 }), (text, tokens) => {
        const sorted = [...tokens].sort((a, b) => a.end - b.end);
        const starts = lineStarts(text);
        const lines = codeLines(text, starts, 1, starts.length, sorted, () => "");
        expect(lines.map((line) => line.segments.map((s) => s.text).join(""))).toEqual(
          text
            .split("\n")
            .map((line, i, all) =>
              (i < all.length - 1 ? line.replace(/\r$/, "") : line).slice(0, MAX_LINE),
            ),
        );
      }),
      { numRuns: 500 },
    );
  });
});
