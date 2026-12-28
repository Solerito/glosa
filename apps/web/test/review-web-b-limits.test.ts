// @vitest-environment happy-dom
/** Límites de los arreglos de referencia, textos, buscador y memoria del repaso (3.9). El número es el del fallo. */
import {
  analyzeProject,
  buildReference,
  createCodeParser,
  createSectionRenderer,
  languageAdapters,
  openInput,
} from "@glosa/engine";
import { cleanup, render, screen } from "@testing-library/react";
import * as fc from "fast-check";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { nodeHost } from "../../../packages/engine/test/node-host";
import { ModuleView } from "../src/components/reference/module";
import { SymbolView } from "../src/components/reference/symbol";
import { Coverage } from "../src/components/screens/coverage";
import { cut, unfenced } from "../src/project/docs";
import { indexReference, type ReferenceData } from "../src/project/reference";
import { createProjectStore } from "../src/project/store";
import { summarizeModel } from "../src/project/summary";
import { searchDocuments } from "../src/search";
import type { ProjectStorage } from "../src/storage/projects";
import { sha256 } from "../src/worker/handler";
import type { Supervisor } from "../src/worker/supervisor";

afterEach(cleanup);

async function analyze(files: Record<string, string>) {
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
  const { project } = result;
  const reference = buildReference(project.model);
  const section = createSectionRenderer(project.model, reference);
  return { project, data: indexReference(project, reference, section) };
}

type Analyzed = Awaited<ReturnType<typeof analyze>>;

const entries = (data: ReferenceData) => [...new Set(data.symbols.values())];

function entryOf(data: ReferenceData, name: string) {
  const found = entries(data).find(({ symbol }) => symbol.declarations[0]?.qualifiedName === name);
  if (!found) throw new Error(name);
  return found;
}

const showSymbol = ({ project, data }: Analyzed, name: string) =>
  render(createElement(SymbolView, { project, data, entry: entryOf(data, name) }));

/** La ficha entera menos el código, que ya trae los comentarios escritos. */
function cardText({ project, data }: Analyzed, name: string) {
  const without = { ...data, sources: new Map<string, string>() };
  const { container } = render(
    createElement(SymbolView, { project, data: without, entry: entryOf(data, name) }),
  );
  const text = container.textContent ?? "";
  cleanup();
  return text;
}

const zipOf = ({ project }: Analyzed, id: string) =>
  createSectionRenderer(project.model)({ symbol: id }) ?? "";

const page = () => document.body.textContent ?? "";

const overload = fc.record({
  summary: fc.boolean(),
  remarks: fc.boolean(),
  deprecated: fc.boolean(),
  example: fc.boolean(),
  throws: fc.boolean(),
  inherit: fc.boolean(),
  /** Cuántas líneas lo separan de la anterior. */
  gap: fc.constantFrom(0, 3, 30),
});

function overloadSource(list: (typeof overload extends fc.Arbitrary<infer T> ? T : never)[]) {
  const written = list.map((each, at) => {
    const lines = [
      each.summary ? `Zz${at}sum.` : "",
      each.remarks ? `@remarks Zz${at}rem.` : "",
      each.deprecated ? `@deprecated Zz${at}dep.` : "",
      each.example ? `@example\nZz${at}exa();` : "",
      each.throws ? `@throws {RangeError} Zz${at}thr.` : "",
      each.inherit ? "@inheritDoc" : "",
    ]
      .filter(Boolean)
      .join("\n")
      .split("\n");
    const comment = lines[0] === "" ? "" : `/**\n${lines.map((l) => ` * ${l}`).join("\n")}\n */\n`;
    return `${"\n".repeat(each.gap)}${comment}export function f(a${at}: T${at}): void;\n`;
  });
  return `${written.join("")}export function f(a: unknown): void {}\n`;
}

describe("3.9 limits: overloads and comments", () => {
  it("42 43: the card says of each overload what the zip says, wherever the comment is", async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(overload, { minLength: 1, maxLength: 4 }), async (list) => {
        const analyzed = await analyze({ "a.ts": overloadSource(list) });
        const id = entryOf(analyzed.data, "f").symbol.declarations[0]?.id as string;
        const zip = zipOf(analyzed, id);
        const card = cardText(analyzed, "f");
        const tokens = (text: string) =>
          [...new Set(text.match(/Zz\d(sum|rem|dep|exa|thr)/g) ?? [])].sort();
        expect(tokens(card)).toEqual(tokens(zip));
        expect(card.includes("Hereda la documentación")).toBe(
          zip.includes("Hereda la documentación"),
        );
      }),
      { numRuns: 60 },
    );
  }, 60_000);

  it("101: the number of lines is that of the declarations, however far apart", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.constantFrom(0, 1, 7, 8, 9, 40), { minLength: 1, maxLength: 4 }),
        async (gaps) => {
          const source = `export class A {\n${gaps
            .map((gap, at) => `${"\n".repeat(gap)}  f(a${at}: T${at}): void;\n`)
            .join("")}  f(a: unknown) {}\n}\n`;
          const analyzed = await analyze({ "a.ts": source });
          const declared = gaps.length + 1;
          const card = cardText(analyzed, "A.f");
          expect(card).toContain(`${declared} líneas`);
        },
      ),
      { numRuns: 20 },
    );
  }, 60_000);

  it.each([
    ["a symbol that does not exist", "/** {@inheritDoc Nope.nothing} */\nexport function f() {}\n"],
    [
      "a circle",
      "/** {@inheritDoc g} */\nexport function f() {}\n/** {@inheritDoc f} */\nexport function g() {}\n",
    ],
    ["itself", "/** @inheritDoc f */\nexport function f() {}\n"],
  ])("43: {@inheritDoc} to %s neither hangs nor differs from the zip", async (_, source) => {
    const analyzed = await analyze({ "a.ts": source });
    const id = entryOf(analyzed.data, "f").symbol.declarations[0]?.id as string;
    const zip = zipOf(analyzed, id);
    const card = cardText(analyzed, "f");
    expect(card.includes("Sin documentar")).toBe(zip.includes("Sin documentar"));
    expect(card.includes("Hereda la documentación")).toBe(zip.includes("Hereda la documentación"));
  });

  it.each([
    ["three backticks", "```ts\nf();\n```"],
    ["four backticks around three", "````md\n```js\nf();\n```\n````"],
    ["two blocks in one example", "```ts\nf();\n```\ntexto\n```ts\ng();\n```"],
    ["an unclosed fence", "```ts\nf();"],
  ])("147: an example with %s shows the same body as the zip", async (_, example) => {
    const written = example
      .split("\n")
      .map((line) => ` * ${line}`)
      .join("\n");
    const analyzed = await analyze({
      "a.ts": `/**\n * F.\n *\n * @example\n${written}\n */\nexport function f() {}\n`,
    });
    const id = entryOf(analyzed.data, "f").symbol.declarations[0]?.id as string;
    const zip = zipOf(analyzed, id).split("**Ejemplo:**\n\n")[1] ?? "";
    const fence = /^(`+)/.exec(zip)?.[1] as string;
    const body = zip.split("\n").slice(1);
    const inside = body.slice(0, body.indexOf(fence)).join("\n");
    showSymbol(analyzed, "f");
    const shown = document.querySelector("pre.code-sample:not([role])")?.textContent;
    expect(shown).toBe(inside);
  });

  it("147: unfenced only takes away a first and a last fence", async () => {
    await fc.assert(
      fc.property(fc.array(fc.constantFrom("```", "```ts", "a", "", "  "), {}), (lines) => {
        const text = lines.join("\n");
        const out = unfenced(text);
        expect(out === text || out === lines.slice(1, -1).join("\n")).toBe(true);
        expect(unfenced(text.replaceAll("\n", "\r\n")).replaceAll("\r\n", "\n")).toBe(out);
      }),
    );
  });
});

const MIXED = {
  "a.ts": `/** Caja. */
export class Box {
  constructor(a: string);
  /** Con número. */
  constructor(a: unknown) {}
  static of(a: number) {}
  of() {}
  get size() { return 1; }
  set size(value: number) {}
}
export function make() { Box.of(1); return new Box("a"); }
`,
  "b.py": `from typing import overload


class Money:
    @overload
    def of(self, a: int) -> None: ...

    def of(self, a):
        """Uno."""

    @property
    def total(self):
        return 1

    @total.setter
    def total(self, value):
        pass
`,
  "C.cs": `namespace N;
public class C {
  public C() {}
  public C(int a) {}
  public static void M(int a) {}
  public void M() {}
  public void M(string a) {}
}
public record R(int A);
public class Use { public void Go() { new C(); C.M(1); } }
`,
};

describe("3.9 limits: copies, counts and search", () => {
  it("41: every module and symbol is copied as the zip has it, after showing its card", async () => {
    const analyzed = await analyze(MIXED);
    const zip = createSectionRenderer(analyzed.project.model);
    for (const { symbol } of entries(analyzed.data)) {
      cardText(analyzed, symbol.declarations[0]?.qualifiedName as string);
    }
    let copied = 0;
    for (const { symbol } of entries(analyzed.data)) {
      for (const { id } of symbol.declarations) {
        expect(analyzed.data.section({ symbol: id })).toBe(zip({ symbol: id }));
        copied += 1;
      }
    }
    for (const module of Object.keys(MIXED)) {
      expect(analyzed.data.section({ module })).toBe(zip({ module }));
    }
    expect(copied).toBeGreaterThan(15);
  });

  it("4 141: the summary and the search count the same symbols as the reference", async () => {
    const analyzed = await analyze(MIXED);
    const groups = entries(analyzed.data).length;
    const { model } = analyzed.project;
    const hits = searchDocuments(model).filter(
      ({ kind }) => kind !== "module" && kind !== "endpoint",
    );
    expect(summarizeModel(model).symbols).toBe(groups);
    expect(hits).toHaveLength(groups);
    const modules = [...analyzed.data.files.values()].reduce((sum, file) => sum + file.symbols, 0);
    expect(modules).toBe(groups);
  });

  it("170: no cut leaves half a character, whatever the text", async () => {
    await fc.assert(
      fc.property(fc.string({ unit: "grapheme", maxLength: 60 }), fc.nat(70), (text, max) => {
        const out = cut(text, max);
        expect(text.startsWith(out)).toBe(true);
        expect(out.length).toBeLessThanOrEqual(max);
        expect(out.isWellFormed()).toBe(true);
        expect(out.length).toBeGreaterThanOrEqual(Math.min(text.length, Math.max(0, max - 1)));
      }),
      { numRuns: 500 },
    );
  });
});

describe("3.9 limits: what is claimed", () => {
  it("8: what a class card says of those that inherit it agrees with it", async () => {
    const analyzed = await analyze({ "a.ts": "export class A {}\nexport class B extends A {}\n" });
    showSymbol(analyzed, "A");
    expect(page()).toContain("Clase");
    expect(screen.queryByRole("heading", { name: "Lo heredan" })).toBeNull();
  });

  it("148: two C# namespaces with the same type leave the import marked as possible", async () => {
    const analyzed = await analyze({
      "One.cs": "namespace Uno;\npublic class Same {}\n",
      "Two.cs": "namespace Dos;\npublic class Same {}\n",
      "Use.cs": "using Uno;\nusing Dos;\npublic class U { Same s; }\n",
    });
    const { data, project } = analyzed;
    const file = data.files.get("Use.cs");
    if (!file?.module) throw new Error("Use.cs");
    render(createElement(ModuleView, { project, data, file, line: null }));
    const zip = createSectionRenderer(project.model)({ module: "Use.cs" }) ?? "";
    const possibles = (text: string) => text.match(/\(posible\)/g)?.length ?? 0;
    const imports = zip.split("## Símbolos")[0] as string;
    expect(possibles(imports)).toBeGreaterThan(0);
    expect(possibles(page())).toBe(possibles(imports));
  });

  it("69: with an unread file, coverage never says that everything is documented", async () => {
    const analyzed = await analyze({ "a.ts": "const a = 1;\n", "b.ts": "export const b = 1;\n" });
    const files = analyzed.project.model.files.map((file) =>
      file.path === "b.ts"
        ? { ...file, status: { kind: "failed" as const, reason: "timeout" as const } }
        : file,
    );
    const model = {
      ...analyzed.project.model,
      files,
      coverage: { documented: 1, total: 1, byModule: [], missing: [] },
    };
    render(createElement(Coverage, { project: { ...analyzed.project, model } }));
    expect(page()).toContain("1 archivo de código no se ha podido leer");
    expect(page()).not.toContain("Todo lo público está documentado");
  });
});

/** Un almacén con un worker de mentira: cada análisis da un proyecto nuevo. */
function memory(save: ProjectStorage["save"]) {
  let next = 0;
  const supervisor = {
    open: () => Promise.resolve({ status: "done", inventory: {} }),
    analyze: () =>
      Promise.resolve({ status: "done", project: { model: {}, sources: [] }, restarts: 0 }),
    restore: () => Promise.resolve({ status: "done", project: { model: {}, sources: [] } }),
    cancel: () => {},
    cancelExport: () => {},
    forgetDiagram: () => {},
    progress: () => ({ avoided: [] }),
  } as unknown as Supervisor;
  const storage = {
    newId: () => `id-${++next}`,
    save,
    read: () => Promise.resolve({}),
  } as unknown as ProjectStorage;
  const store = createProjectStore(() => supervisor, storage);
  const open = () => store.open("zip", () => Promise.resolve({} as never));
  const settledSave = () => vi.waitFor(() => expect(store.getSave()).not.toBe("saving"));
  const analyzed = async () => {
    await open();
    await store.analyze();
    await settledSave();
    return store.getOwner() as number;
  };
  return { store, open, analyzed, settledSave };
}

const full = () => Promise.resolve({ ok: false as const, reason: "quota" as const });
const ok = () => Promise.resolve({ ok: true as const });
const broken = () => Promise.reject(new Error("sin red"));

describe("3.9 limits: what is kept in memory", () => {
  it("L1: three openings in a row, a failed one and a cancelled one keep the unsaved one", async () => {
    const { store, open, analyzed } = memory(full);
    const first = await analyzed();
    await open();
    await open();
    await open();
    await store.open("folder", broken);
    await store.open("github", broken);
    const pending = store.open("zip", () => new Promise(() => {}));
    void pending;
    store.cancel();
    await store.openSaved("otro");
    expect(store.holds(first)).toBe(true);
    store.follow(null, first);
    expect(store.getOwner()).toBe(first);
  });

  it("L1: a second opening before the first ends does not lose the one left behind", async () => {
    const { store, open, analyzed } = memory(full);
    const first = await analyzed();
    void store.open("zip", () => new Promise(() => {}));
    void store.open("zip", () => new Promise(() => {}));
    expect(store.holds(first)).toBe(true);
    await open();
    expect(store.holds(first)).toBe(true);
  });

  it("L1: an unsaved project is not replaced by one that ends up saved", async () => {
    let finish: (value: { ok: true }) => void = () => {};
    let saves = 0;
    const { store, open, analyzed } = memory(() =>
      saves++ === 0 ? full() : new Promise((resolve) => (finish = resolve)),
    );
    const first = await analyzed();
    await open();
    await store.analyze();
    expect(store.getSave()).toBe("saving");
    await vi.waitFor(() => expect(saves).toBe(2));
    // Se abre otro antes de que el segundo acabe de guardarse.
    await open();
    finish({ ok: true });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(store.holds(first)).toBe(true);
  });

  it("121: what another tab deletes stays in memory as removed", async () => {
    const { store, open, analyzed } = memory(ok);
    await analyzed();
    const id = (store.getState() as { id: string }).id;
    const owner = store.getOwner() as number;
    await open();
    store.removedElsewhere([id]);
    store.follow(id, owner);
    expect(store.getOwner()).toBe(owner);
    expect(store.getSave()).toBe("removed");
  });
});
