// @vitest-environment happy-dom
/** Tarea 3.9, lote 4c (web): intentos de romperlo. */
import {
  analyzeProject,
  buildDiagram,
  buildReference,
  createCodeParser,
  createSectionRenderer,
  type DiagramRequest,
  languageAdapters,
  openInput,
  type ProjectModel,
  type StoredProject,
} from "@glosa/engine";
import { cleanup, render, screen } from "@testing-library/react";
import * as fc from "fast-check";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { nodeHost } from "../../../packages/engine/test/node-host";
import { Comment } from "../src/components/comment";
import { SymbolView } from "../src/components/reference/symbol";
import { DEFAULT_CHOICES, requestFor } from "../src/features/diagrams/session";
import { type Block, type Inline, parseComment } from "../src/project/comment";
import { indexReference } from "../src/project/reference";
import { createModelAssembler, modelParts } from "../src/worker/diagram-model";
import { sha256 } from "../src/worker/handler";

afterEach(cleanup);

async function load(files: Record<string, string>) {
  const opened = await openInput(
    {
      kind: "files",
      origin: { kind: "folder", folderName: "demo" },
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
  const project: StoredProject = result.project;
  const reference = buildReference(project.model);
  const data = indexReference(project, reference, createSectionRenderer(project.model, reference));
  return { project, data };
}

// --- comentarios ---

const inlineText = (parts: Inline[]) =>
  parts.map((part) => (part.kind === "link" ? part.label : part.text)).join("");
const blockText = (block: Block) =>
  block.kind === "code"
    ? block.text
    : block.kind === "paragraph"
      ? inlineText(block.parts)
      : block.items.map(inlineText).join(" ");

const token = fc.constantFrom(
  "PALABRA",
  "PALABRA",
  "PALABRA",
  " ",
  "\n",
  "\n\n",
  "\n  ",
  "\n- ",
  "\n1. ",
  "\n2024. ",
  "`",
  "``",
  "\n```\n",
  "\n````\n",
  "\n~~~\n",
  "<img src=x onerror=a>",
  "[x](javascript:alert(1))",
  "![y](http://example.invalid/a.png)",
  "{@link http://example.invalid z}",
);
const commentText = fc.array(token, { maxLength: 40 }).map((tokens) => {
  let at = 0;
  // Cada palabra es distinta, para saber cuál falta.
  const text = tokens.map((each) => (each === "PALABRA" ? `w${at++}q ` : each)).join("");
  // Lo que va en la línea que abre una valla es el nombre del lenguaje y no se enseña.
  return text.replace(/^([ \t]*(?:`{3,}|~{3,}))/gm, "$1\n");
});

describe("fallo 45/162/165: propiedades del texto de un comentario", () => {
  it("fallo 45: no se pierde ni se desordena ninguna palabra", async () => {
    await fc.assert(
      fc.asyncProperty(commentText, async (text) => {
        const shown = parseComment(text).map(blockText).join(" ");
        expect(shown.match(/w\d+q/g) ?? []).toEqual(text.match(/w\d+q/g) ?? []);
      }),
      { numRuns: 1500 },
    );
  });

  it("fallo 165: nada del comentario acaba en HTML, imagen ni enlace", async () => {
    await fc.assert(
      fc.asyncProperty(commentText, async (text) => {
        const html = renderToStaticMarkup(<Comment text={text} resolve={() => null} />);
        expect(html).not.toMatch(/<(a|img|script|iframe)\b/);
      }),
      { numRuns: 500 },
    );
  });

  it("fallo 45: un elemento tras la continuación de otro sigue siendo un elemento", () => {
    // El segundo párrafo del primer elemento, sangrado, y el siguiente número pegado.
    const blocks = parseComment("1. Abre\n\n   Con cuidado.\n2. Cierra");
    const items = blocks.flatMap((block) =>
      block.kind === "list" ? block.items.map(inlineText) : [],
    );
    expect(items).toContain("Cierra");
  });

  const shapes: [string, (n: number) => string][] = [
    ["acentos sueltos", (n) => "`a".repeat(n / 2)],
    ["dobles sin cerrar", (n) => `\`\`${"a`".repeat(n / 2)}`],
    ["triples sin cerrar", (n) => `x \`\`\`${"a``".repeat(n / 3)}`],
    ["muchos triples con cola", (n) => "x ```a````".repeat(n / 9)],
    ["enlaces sin cerrar", (n) => "{@link ".repeat(n / 7)],
    ["solo acentos", (n) => `${"`".repeat(n)}a\``],
    ["líneas en blanco", (n) => `- a\n${"\n".repeat(n)}b`],
    ["espacios y saltos", (n) => `a\n${" \t".repeat(n / 2)}b`],
    ["elementos", (n) => "- a\n".repeat(n / 4)],
    ["continuaciones", (n) => `- a\n${" b\n".repeat(n / 3)}`],
    ["vallas crecientes", (n) => "~~~\n~~~~\n".repeat(n / 9)],
    ["viñeta con espacios", (n) => `-${" ".repeat(n)}\u2028x`],
  ];
  it.each(shapes)("fallo 162: coste con %s hasta 1 MB", (_, make) => {
    const times = [250_000, 500_000, 1_000_000].map((n) => {
      const text = make(n);
      const from = performance.now();
      parseComment(text);
      return performance.now() - from;
    });
    console.log(_, times.map((each) => each.toFixed(0)).join(" / "), "ms");
    expect(times[2]).toBeLessThan(1500);
  });
});

// --- diagramas ---

const RICH: Record<string, string> = {
  "src/a.ts": `import { Pool } from "pg";
import { helper } from "./b";
export interface Shape<T> { area(): T }
export abstract class Base { protected n = 0; static make(): Base { return helper(); } }
@Entity()
export class Square extends Base implements Shape<number> {
  private side: number = 1;
  area(): number; area(x?: number): number { return this.hide() + helper().n; }
  private hide() { return 1; }
}
export type Alias = Square | Base;
export enum Color { Red }
export function start() { new Square().area(); }
`,
  "src/b.ts": `import { Base, start } from "./a";
export const helper = (): Base => Base.make();
export function again() { start(); }
`,
  "cs/a.cs": `namespace Demo;
public class Result { public void Fail() {} }
public class Result<T> : Result { [Obsolete] public T? Value { get; set; } public void Ok() => Fail(); }
public record Pair<A, B>(A First, B Second);
public partial class Part {} public partial class Part { public int N; }
`,
  "py/a.py": `from functools import singledispatch
class Model:
    def save(self): self._x()
    def _x(self): pass
@singledispatch
def fmt(v): return v
@fmt.register
def _(v: int): return v
`,
  "server.js": `const express = require("express");
const app = express();
app.get("/a", (req, res) => res.send("a"));
`,
  "db/schema.prisma": `model User {
  id Int @id
  posts Post[]
}
model Post {
  id Int @id
  user User @relation(fields: [userId], references: [id])
  userId Int
}
`,
  "docker-compose.yml": "services:\n  web:\n    build: .\n  db:\n    image: postgres\n",
  "package.json": '{"name":"demo","dependencies":{"express":"5","pg":"8"}}',
  "test/a.test.ts": `import { start } from "../src/a";
export function check() { start(); }
`,
};

/** Apunta lo que se pide de la copia y ella no lleva, aunque el original sí. */
function watched(copy: unknown, full: unknown, path: string, missing: Set<string>): unknown {
  if (typeof copy !== "object" || copy === null || typeof full !== "object" || full === null) {
    return copy;
  }
  return new Proxy(copy as Record<string | symbol, unknown>, {
    get(target, key) {
      const original = (full as Record<string | symbol, unknown>)[key];
      if (typeof key === "string" && !(key in target) && key in (full as object)) {
        missing.add(`${path}.${key}`);
        return original;
      }
      const value = Reflect.get(target, key);
      if (typeof value === "function") return value;
      const step = Array.isArray(target) ? path : `${path}.${String(key)}`;
      return watched(value, original, step, missing);
    },
  });
}

describe("fallo 127: la copia del modelo para el worker", () => {
  it("fallo 127: ningún diagrama pide un campo que la copia no lleve", async () => {
    const { project } = await load(RICH);
    const { model } = project;
    const assembler = createModelAssembler();
    for (const part of modelParts(model)) assembler.add(structuredClone(part));
    const copy = assembler.model();
    const missing = new Set<string>();
    const spy = watched(copy, model, "model", missing) as ProjectModel;

    const folders = [null, "src", "cs"];
    const origins = model.symbols.filter(({ callable }) => callable !== null).map(({ id }) => id);
    let drawn = 0;
    for (const folder of folders) {
      const base = { folder, symbol: null, depth: 4, direction: "both" as const, ignored: [] };
      const asked = [
        ...(["dependencies", "classes", "entities", "architecture"] as const).map((kind) => ({
          ...base,
          kind,
        })),
        ...origins.map((symbol) => ({ ...base, kind: "calls" as const, symbol })),
      ];
      for (const each of asked) {
        for (const external of [false, true]) {
          const choices = { ...DEFAULT_CHOICES, external, tests: external };
          const request = requestFor(
            each as Parameters<typeof requestFor>[0],
            choices,
          ) as DiagramRequest;
          const graph = buildDiagram(spy, request);
          expect(graph).toEqual(buildDiagram(model, request));
          drawn += graph.nodes.length;
        }
      }
    }
    expect(drawn).toBeGreaterThan(20);
    expect([...missing]).toEqual([]);
  });
});

// --- errores: la ficha y el zip ---

const NOTES = [
  "",
  "@throws",
  "@throws {RangeError}",
  "@throws {RangeError} si es negativo",
  "@throws si falla",
  "@throws RangeError si es negativo",
  "@throws {@link RangeError} si es negativo",
  "@throws {TypeError} si no es número",
  "@throws MiException: nunca",
];
const BODIES = [
  "",
  'throw new RangeError("x");',
  "try { x(); } catch (e) { throw e; }",
  'if (x) throw new RangeError("x"); try { x(); } catch (e) { throw e; }',
  "throw x;",
];

describe("fallo 137/138: la ficha y el zip dicen los mismos errores", () => {
  it("fallo 137: con cada comentario y cada cuerpo, las mismas líneas", async () => {
    const cases = NOTES.flatMap((note) => BODIES.map((body) => ({ note, body })));
    const source = cases
      .map(
        ({ note, body }, at) =>
          `${note ? `/** ${note} */\n` : ""}export function f${at}(x: any) { ${body} }`,
      )
      .join("\n");
    const { project, data } = await load({ "a.ts": source });
    const different: unknown[] = [];
    cases.forEach((each, at) => {
      const entry = [...data.symbols.values()].find(
        ({ symbol }) => symbol.declarations[0]?.name === `f${at}`,
      );
      if (!entry) throw new Error(`f${at}`);
      const zip = data.section({ symbol: entry.symbol.declarations[0]?.id as string }) ?? "";
      const list = /\*\*Errores[^*]*:\*\*\n\n((?:(?:- | {2}).*(?:\n|$))+)/.exec(zip)?.[1] ?? "";
      const inZip = list.split("\n").filter((line) => line.startsWith("- ")).length;
      render(<SymbolView project={project} data={data} entry={entry} />);
      const heading = screen.queryByRole("heading", { level: 2, name: /^Errores/ });
      const inPage = heading?.closest("section")?.querySelectorAll("li").length ?? 0;
      if (inPage !== inZip) different.push({ ...each, inZip, inPage });
      cleanup();
    });
    expect(different).toEqual([]);
  });
});

// --- sobrecargas privadas y tipos en partes ---

describe("fallo 130/127: nada privado a la vista y dos tipos nunca juntos", () => {
  const SHOP = `namespace Demo;

public class Shop
{
    /// <summary>SECRETO</summary>
    private void A() { throw new SecretError(); }
    public void A(string street) {}
}
`;

  it("fallo 130: la sobrecarga privada no asoma en la ficha", async () => {
    const { project, data } = await load({ "a.cs": SHOP });
    const entry = [...data.symbols.values()].find(
      ({ symbol }) => symbol.declarations[0]?.qualifiedName === "Shop.A",
    );
    if (!entry) throw new Error("Shop.A");
    const { container } = render(<SymbolView project={project} data={data} entry={entry} />);
    const shown = container.textContent ?? "";
    expect(shown).toContain("public void A(string street)");
    expect(shown).not.toMatch(/private void|SECRETO|SecretError|privado/);
    expect(data.section({ symbol: entry.symbol.declarations[1]?.id as string })).not.toBeNull();
  });

  it("fallo 127: dos tipos del mismo nombre en dos espacios de nombres no se juntan", async () => {
    const { data } = await load({
      "a.cs": `namespace A { public class X { public void One() {} } }
namespace B { public class X { public void Two() {} } }
`,
    });
    const types = new Set(
      [...data.symbols.values()].filter(({ symbol }) => symbol.declarations[0]?.name === "X"),
    );
    expect(types.size).toBe(2);
  });
});
