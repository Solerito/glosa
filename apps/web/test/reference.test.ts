import {
  analyzeProject,
  buildReference,
  createCodeParser,
  languageAdapters,
  openInput,
  type StoredProject,
} from "@glosa/engine";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { nodeHost } from "../../../packages/engine/test/node-host";
import { MAX_FRAGMENT, readRoute, routeHref } from "../src/navigation/fragment";
import { codeLines, lineStarts, MAX_LINE, toneOf } from "../src/project/code";
import { parseComment, parseInline } from "../src/project/comment";
import { lineNotes } from "../src/project/notes";
import { githubUrl, indexReference, uniqueSymbol } from "../src/project/reference";
import { sha256 } from "../src/worker/handler";

describe("fragment", () => {
  const word = fc.string({ unit: "grapheme", minLength: 1, maxLength: 200 });

  it("reads back what it writes, whatever the names", async () => {
    await fc.assert(
      fc.property(word, word, fc.integer({ min: 1, max: 1_000_000 }), (module, symbol, line) => {
        const found = readRoute(routeHref({ module, symbol, line }));
        expect(found).toEqual({ view: "referencia", module, symbol, line, broken: false });
      }),
    );
  });

  it("never throws", async () => {
    await fc.assert(fc.property(fc.string(), (text) => void readRoute(`#${text}`)));
  });

  it("says when a link is broken", () => {
    for (const hash of [
      "#vista=referencia&linea=0",
      "#vista=referencia&linea=1e3",
      "#vista=referencia&simbolo=",
      `#vista=referencia&simbolo=${"a".repeat(MAX_FRAGMENT)}`,
    ]) {
      expect(readRoute(hash)).toMatchObject({ view: "referencia", broken: true });
    }
    expect(readRoute("#vista=referencia&simbolo=%")).toMatchObject({ symbol: "%" });
    // Una vista que no existe es un enlace roto (fallo 6 del repaso).
    expect(readRoute("#vista=__proto__")).toMatchObject({ view: "referencia", broken: true });
  });
});

describe("comment", () => {
  it("splits paragraphs, lists and inline code", () => {
    expect(parseComment("Uno\ndos `a`.\n\n- b\n  sigue\n- c\n1. d")).toMatchObject([
      { kind: "paragraph", parts: [{ text: "Uno dos " }, { kind: "code" }, { text: "." }] },
      { kind: "list", ordered: false, items: [[{ text: "b sigue" }], [{ text: "c" }]] },
      { kind: "list", ordered: true, items: [[{ text: "d" }]] },
    ]);
  });

  it("keeps HTML and Markdown links as text", () => {
    const text = "<img src=x onerror=alert(1)> [x](javascript:alert(1))";
    expect(parseComment(text)).toEqual([{ kind: "paragraph", parts: [{ kind: "text", text }] }]);
  });

  it("reads code between double backticks, as Python writes it", () => {
    expect(parseInline("``a``, ``b`` y `c`")).toEqual([
      { kind: "code", text: "a" },
      { kind: "text", text: ", " },
      { kind: "code", text: "b" },
      { kind: "text", text: " y " },
      { kind: "code", text: "c" },
    ]);
    // Dentro puede haber acentos sueltos, también al final.
    expect(parseInline("``a`b`` ``:ref:`x```")).toEqual([
      { kind: "code", text: "a`b" },
      { kind: "text", text: " " },
      { kind: "code", text: ":ref:`x`" },
    ]);
  });

  it("does not hang on backticks that never close", () => {
    for (const piece of ["`", "``a", "``a`", "``a` ", "```a"]) {
      const text = piece.repeat(200_000);
      const start = performance.now();
      const parts = parseInline(text);
      expect(performance.now() - start).toBeLessThan(2000);
      expect(parts.length).toBeGreaterThan(0);
    }
  });

  it("reads the forms of {@link}", () => {
    expect(parseInline("{@link a} {@link b|la b} {@linkcode c la c}")).toMatchObject([
      { target: "a", label: "a" },
      { text: " " },
      { target: "b", label: "la b" },
      { text: " " },
      { target: "c", label: "la c" },
    ]);
  });
});

describe("code", () => {
  const cut = (left: number) => `…${left}`;

  it("gives three tones", () => {
    expect(["comment", "keyword", "string.special", "constant.builtin"].map(toneOf)).toEqual([
      "quiet",
      "strong",
      "strong",
      "strong",
    ]);
    expect(["constant", "function.method", "variable"].map(toneOf)).toEqual([
      "plain",
      "plain",
      "plain",
    ]);
  });

  it("cuts lines by string positions, without carriage returns", () => {
    const source = "/* a\r\nb */ const x\r\n";
    const tokens = [
      { start: 0, end: 10, name: "comment" },
      { start: 11, end: 16, name: "keyword" },
    ];
    expect(
      codeLines(source, lineStarts(source), 2, 2, tokens, cut).map(({ segments }) => ({
        segments,
      })),
    ).toEqual([
      {
        segments: [
          { text: "b */", tone: "quiet" },
          { text: " ", tone: "plain" },
          { text: "const", tone: "strong" },
          { text: " x", tone: "plain" },
        ],
      },
    ]);
  });

  it("does not paint a huge line whole", () => {
    const source = "a".repeat(1_000_000);
    const [line] = codeLines(source, lineStarts(source), 1, 1, [], cut);
    expect(line?.segments.map(({ text }) => text.length)).toEqual([MAX_LINE, 7]);
  });
});

async function analyzed(files: Record<string, string>): Promise<StoredProject> {
  const opened = await openInput(
    {
      kind: "files",
      origin: { kind: "github", owner: "o w", repo: "r#1", ref: "feature/á" },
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

describe("reference data", () => {
  it("indexes modules, symbols by name, notes and GitHub links", async () => {
    const project = await analyzed({
      "src/a b/x.ts":
        "export function one() {\n  two();\n  throw new RangeError();\n}\nfunction two() {}\n",
      "src/y.ts": "export function two() {}\nexport const __proto__x = 1;\n",
    });
    const data = indexReference(project, buildReference(project.model));

    expect(data.ordered.map(({ path, symbols }) => [path, symbols])).toEqual([
      ["src/a b/x.ts", 2],
      ["src/y.ts", 2],
    ]);
    expect(data.tree.folders.map(({ name }) => name)).toEqual(["src"]);
    // Dos se llaman `two`: el enlace no elige.
    expect(uniqueSymbol(data, "two")).toBeNull();
    const one = uniqueSymbol(data, "one");
    expect(one).not.toBeNull();
    expect(data.symbols.get("__proto__")).toBeUndefined();
    expect(lineNotes(data, one?.symbol.declarations ?? []).notes).toMatchObject([
      { startLine: 2, calls: [{ name: "two", certain: true }], throws: [] },
      { startLine: 3, calls: [], throws: ["RangeError"] },
    ]);
    expect(githubUrl(project.model, "src/a b/x.ts", 1, 4)).toBe(
      "https://github.com/o%20w/r%231/blob/feature/%C3%A1/src/a%20b/x.ts#L1-L4",
    );
  });
});
