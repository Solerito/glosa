// @vitest-environment happy-dom
/** Lo que la web hace con los cambios del motor de la 3.10 (R13, R16 y R19). */
import {
  analyzeProject,
  buildDiagram,
  buildReference,
  createCodeParser,
  createSectionRenderer,
  languageAdapters,
  openInput,
  type StoredProject,
} from "@glosa/engine";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { nodeHost } from "../../../packages/engine/test/node-host";
import { Comment } from "../src/components/comment";
import { SymbolView } from "../src/components/reference/symbol";
import { SafeMarkdown } from "../src/components/safe-markdown";
import { DiagramsScreen } from "../src/features/diagrams/diagrams-screen";
import { loadFunctions, overloadKey } from "../src/features/diagrams/functions";
import { drawPng } from "../src/features/diagrams/png";
import { parseComment } from "../src/project/comment";
import { saveFile } from "../src/project/download";
import { indexReference } from "../src/project/reference";
import { sha256 } from "../src/worker/handler";

vi.mock("../src/project/use-project", async () => {
  const { layoutDiagram } = await import("@glosa/engine");
  return {
    projectStore: {
      layout: vi.fn(async (graph) => ({ status: "done", layout: layoutDiagram(graph) })),
      cancelLayout: vi.fn(),
      diagram: vi.fn(() => new Promise(() => {})),
      cancelDiagram: vi.fn(),
    },
  };
});
vi.mock("../src/project/download", () => ({ saveFile: vi.fn() }));
vi.mock("../src/features/diagrams/png", async (original) => {
  const real = await original<typeof import("../src/features/diagrams/png")>();
  return {
    ...real,
    drawPng: vi.fn(async () => ({
      bytes: new Uint8Array(),
      scale: 2,
      width: 1,
      height: 1,
      reduced: false,
    })),
  };
});

const copied = vi.fn(async (_text: string) => {});
beforeEach(() => {
  vi.mocked(saveFile).mockClear();
  vi.mocked(drawPng).mockClear();
  copied.mockClear();
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: copied },
  });
});
afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "#");
});

async function analyze(files: Record<string, string>): Promise<StoredProject> {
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
  return result.project;
}

const idOf = (project: StoredProject, name: string) =>
  project.model.symbols.find((symbol) => symbol.qualifiedName === name)?.id as string;

/** Una llamada deducida: solo una clase tiene `save`. */
const CALLS = {
  "a.ts": "export class Repo {\n  save() {}\n}\nexport function run(repo) {\n  repo.save();\n}\n",
  "b.ts": "export function other() {}\nexport function sure() {\n  other();\n}\n",
};

let calls: StoredProject;
beforeAll(async () => {
  calls = await analyze(CALLS);
});

function show(project: StoredProject, hash: string) {
  window.history.replaceState(null, "", hash);
  return render(<DiagramsScreen project={project} />);
}
const callsFrom = (name: string) =>
  `#vista=diagramas&tipo=llamadas&simbolo=${encodeURIComponent(idOf(calls, name))}`;
const written = async (extension: string) => {
  await waitFor(() =>
    expect(vi.mocked(saveFile).mock.calls.some(([file]) => file.endsWith(extension))).toBe(true),
  );
  const found = vi.mocked(saveFile).mock.calls.find(([file]) => file.endsWith(extension));
  return new TextDecoder().decode(found?.[2] as Uint8Array);
};
const press = async (name: string) => fireEvent.click(await screen.findByRole("button", { name }));

/** El texto del SVG y del Mermaid por los cinco caminos de la exportación. */
async function taken() {
  await press("Descargar SVG");
  const svg = await written(".svg");
  await press("Descargar PNG");
  await waitFor(() => expect(drawPng).toHaveBeenCalled());
  const png = vi.mocked(drawPng).mock.calls[0]?.[0] as string;
  await press("Descargar Mermaid");
  const mmd = await written(".mmd");
  await press("Copiar Mermaid");
  await waitFor(() => expect(copied).toHaveBeenCalled());
  return { svg, png, mmd, clip: copied.mock.calls[0]?.[0] as string };
}

describe("R19: the function it starts from, in what is taken away", () => {
  it("is marked in SVG, PNG and Mermaid, downloaded and copied", async () => {
    show(calls, callsFrom("run"));
    const { svg, png, mmd, clip } = await taken();
    expect(svg).toContain("Doble borde: la función de partida.");
    expect(png).toContain("Doble borde: la función de partida.");
    expect(mmd).toContain('[["run · función de partida"]]');
    expect(clip).toBe(mmd);
  });

  it("is not in a diagram of another kind", async () => {
    show(calls, "#vista=diagramas&tipo=clases");
    const { svg, png, mmd, clip } = await taken();
    for (const text of [svg, png, mmd, clip]) expect(text).not.toContain("función de partida");
  });
});

describe("R19: what a dashed line is", () => {
  const note = () => screen.queryByText(/^Las líneas discontinuas/)?.textContent;

  it("is explained with a deduced call, without saying there are several", async () => {
    expect(calls.model.relations.some(({ confidence }) => confidence === "inferred")).toBe(true);
    show(calls, callsFrom("run"));
    await screen.findByRole("group", { name: "Diagrama de llamadas" });
    expect(note()).toContain("deducido");
    expect(document.querySelector('path[stroke-dasharray="6 4"]')).toBeTruthy();
    expect(screen.getByRole("list", { name: "Qué significan las líneas" }).textContent).toContain(
      "posible",
    );
  });

  it("is not explained when every call is sure", async () => {
    show(calls, callsFrom("sure"));
    await screen.findByRole("group", { name: "Diagrama de llamadas" });
    expect(note()).toBeUndefined();
  });

  /** Dos módulos que se importan, con la certeza que se pida. */
  const imports = (...how: string[]) => {
    const span = {
      startLine: 1,
      startColumn: 0,
      endLine: 1,
      endColumn: 1,
      startOffset: 0,
      endOffset: 1,
    };
    const paths = ["a.ts", "b.ts", "c.ts"];
    const ends: [string, string][] = [
      ["a.ts", "b.ts"],
      ["b.ts", "a.ts"],
      ["c.ts", "a.ts"],
    ];
    return {
      model: {
        name: "demo",
        modules: paths.map((path) => ({ id: path, path, name: path, language: "typescript" })),
        symbols: [],
        relations: how.map((confidence, i) => ({
          kind: "imports",
          from: ends[i]?.[0],
          targets: [{ kind: "module", id: ends[i]?.[1] }],
          confidence,
          at: { path: "a.ts", span },
        })),
        files: paths.map((path) => ({
          path,
          isTest: false,
          role: "source",
          status: { kind: "analyzed" },
        })),
        endpoints: [],
        entities: [],
        facts: { docker: { status: "missing", lookedIn: [] } },
      },
    } as unknown as StoredProject;
  };

  it("R19: with a deduced import, the cycles note does not say the dashed ones are left out", async () => {
    show(imports("inferred", "exact", "ambiguous"), "#vista=diagramas");
    await screen.findByRole("group", { name: "Diagrama de dependencias" });
    expect(note()).toContain("deducido");
    expect(screen.queryByText("Los imports posibles no cuentan para los ciclos.")).toBeNull();
    expect(
      screen.getByText(
        "Los imports con varios destinos posibles no cuentan para los ciclos; los deducidos, sí.",
      ),
    ).toBeTruthy();
  });

  it("without deduced imports, the cycles note stays", async () => {
    show(imports("exact", "exact", "ambiguous"), "#vista=diagramas");
    expect(
      await screen.findByText("Los imports posibles no cuentan para los ciclos."),
    ).toBeTruthy();
  });
});

describe("R19: what the checkbox of the calls takes away", () => {
  const LABEL = "Incluir llamadas con varios destinos posibles";
  const dashed = () => document.querySelector('path[stroke-dasharray="6 4"]');
  const uncheck = async () => {
    await screen.findByRole("group", { name: "Diagrama de llamadas" });
    fireEvent.click(screen.getByRole("checkbox", { name: LABEL }));
  };

  it("leaves the deduced calls, still dashed", async () => {
    show(calls, callsFrom("run"));
    await uncheck();
    await waitFor(() => expect(screen.getByText("Filtros: 1 puesto")).toBeTruthy());
    expect(dashed()).toBeTruthy();
    expect(screen.queryByRole("button", { name: LABEL })).toBeNull();
  });

  it("takes away the ones with several targets, and offers them back by the same name", async () => {
    const several = await analyze({
      "a.ts":
        "export class A {\n  save() {}\n}\nexport class B {\n  save() {}\n}\n" +
        "export function run(repo) {\n  repo.save();\n}\n",
    });
    show(
      several,
      `#vista=diagramas&tipo=llamadas&simbolo=${encodeURIComponent(idOf(several, "run"))}`,
    );
    await screen.findByRole("group", { name: "Diagrama de llamadas" });
    expect(dashed()).toBeTruthy();
    await uncheck();
    fireEvent.click(await screen.findByRole("button", { name: LABEL }));
    await waitFor(() => expect(dashed()).toBeTruthy());
  });
});

describe("R19: one box for each `_` function", () => {
  const FILES = {
    "show.py": [
      "from functools import singledispatch",
      "",
      "@singledispatch",
      "def show(value):",
      "    pass",
      "",
      "@show.register",
      "def _(value: int):",
      "    pass",
      "",
      "@show.register",
      "def _(value: str):",
      "    pass",
      "",
      "class A:",
      "    @x.register",
      "    def _(self):",
      "        pass",
      "",
      "    @x.register",
      "    def _(self, a):",
      "        pass",
      "",
    ].join("\n"),
    "plain.py": "def _(a):\n    pass\n\ndef _(b):\n    pass\n",
    "over.ts":
      "export function f(a: string): void;\nexport function f(a: number): void;\nexport function f(a: unknown) {}\nexport class B {\n  static g() {}\n  g() {}\n}\n",
  };

  it("groups the functions as the engine draws them", async () => {
    const project = await analyze(FILES);
    const callables = project.model.symbols.filter(({ kind }) =>
      ["function", "method", "constructor"].includes(kind),
    );
    /** Sin llamadas, el diagrama de cada una es su caja sola. */
    const boxOf = (from: string) => {
      const graph = buildDiagram(project.model, {
        kind: "calls",
        from,
        depth: 1,
        direction: "both",
        possible: true,
        tests: false,
        groups: new Map(),
      });
      expect(graph.nodes).toHaveLength(1);
      return graph.nodes[0]?.id as string;
    };
    const groups = (key: (symbol: (typeof callables)[number]) => string) => {
      const found = new Map<string, string[]>();
      for (const symbol of callables) {
        found.set(key(symbol), [...(found.get(key(symbol)) ?? []), symbol.id]);
      }
      return [...found.values()].sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    };
    expect(groups(overloadKey)).toEqual(groups(({ id }) => boxOf(id)));
    // Cuatro `_` decoradas, una sin decorar, `show`, `f` y las dos `g`.
    expect((await loadFunctions(project, false)).count).toBe(9);
  });
});

describe("R13: `<code>` inside an `<item>` of a C# comment", () => {
  const lines = (...all: string[]) => all.map((line) => `/// ${line}`).join("\n");
  const SOURCE = `${lines(
    "<summary><list>",
    "<item>Uno <code>x();</code> después",
    "<list><item>Sub</item></list></item>",
    "<item>Dos</item>",
    "</list></summary>",
  )}
public class Listed { }

${lines("<summary><list>", "<item>Uno</item>", "</list>", "<code>y();</code></summary>")}
public class After { }
`;
  let project: StoredProject;
  beforeAll(async () => {
    project = await analyze({ "a.cs": SOURCE });
  });

  async function card(name: string) {
    const reference = buildReference(project.model);
    const data = indexReference(
      project,
      reference,
      createSectionRenderer(project.model, reference),
    );
    const entry = [...data.symbols.values()].find(
      ({ symbol }) => symbol.declarations[0]?.qualifiedName === name,
    );
    if (!entry) throw new Error(name);
    return render(<SymbolView project={project} data={data} entry={entry} />).container;
  }

  it("the card keeps the code, what follows and the sublist inside the item", async () => {
    const found = await card("Listed");
    const code = found.querySelector("pre.code-sample") as HTMLElement;
    const item = code.closest("li") as HTMLElement;
    expect(item?.textContent).toMatch(/Uno.*x\(\);.*después.*Sub/s);
    const list = item.parentElement as HTMLElement;
    expect([...list.children].map((one) => one.textContent)).toHaveLength(2);
    expect(item.querySelector("ul li")?.textContent).toBe("Sub");
  });

  it("the card leaves outside the list the code that comes after it", async () => {
    const found = await card("After");
    expect(found.querySelector("pre.code-sample")?.closest("li")).toBeNull();
    expect(found.querySelectorAll("ul.list-disc li")).toHaveLength(1);
  });

  it("the Markdown preview reads it as the zip writes it", async () => {
    // Lo que escribe el zip, según `packages/engine/test/docs-310.test.ts`.
    const source = "- Uno\n\n  ```\n  x();\n  ```\n\n  después\n  - Sub\n- Dos";
    const { container } = render(<SafeMarkdown source={source} />);
    await waitFor(() => expect(container.querySelector("pre")).toBeTruthy());
    const item = container.querySelector("pre")?.closest("li") as HTMLElement;
    expect(item.textContent).toMatch(/Uno.*x\(\);.*después.*Sub/s);
    expect(item.querySelector("ul li")?.textContent).toBe("Sub");
    expect((item.parentElement as HTMLElement).children).toHaveLength(2);
  });
});

describe("R13: what follows a sub-bullet", () => {
  const listed = (below: string) => `- a\n\`\`\`\n  x\n\`\`\`\n  - sub\n${below}\n- b`;
  /** El texto del primer elemento de fuera y el de su subviñeta. */
  const card = (below: string) => {
    const { container } = render(<Comment text={listed(below)} format="xml" />);
    const outer = container.querySelector("li") as HTMLElement;
    return {
      sub: outer.querySelector("ul li")?.textContent,
      after: outer.querySelector("ul")?.nextSibling?.textContent ?? null,
      code: outer.querySelector("pre")?.textContent,
      items: container.querySelector("ul")?.children.length,
    };
  };

  it.each([
    ["pegada", "    sigue sub", "sub sigue sub"],
    ["pegada, una columna más", "   sigue sub", "sub sigue sub"],
    ["tras una línea en blanco", "\n    sigue sub", "sub\n\nsigue sub"],
    ["varias", "    sigue\n    sub", "sub sigue sub"],
  ])("more indented, stays inside it: %s", (_, below, sub) => {
    expect(card(below)).toEqual({ sub, after: null, code: "  x", items: 2 });
  });

  it("a deeper number in a numbered list stays inside it too, on its own line", () => {
    const [list] = parseComment("1. a\n```\nx\n```\n   - sub\n     7. cosa\n2. b", true);
    const sublist = list?.kind === "list" ? list.items[0]?.at(-1) : undefined;
    expect(sublist).toMatchObject({
      kind: "sublist",
      items: [[{ text: "sub" }, { text: "\n" }, { text: "7. cosa" }]],
    });
  });

  it.each([
    ["a la altura de la viñeta", "  cola", "\ncola"],
    ["sin sangrar", "cola", "\ncola"],
    ["tras una línea en blanco, a su altura", "\n  cola", "\n\ncola"],
  ])("not more indented, stays in the outer item, as before: %s", (_, below, after) => {
    const found = card(below);
    expect(found.sub).toBe("sub");
    expect(found.after).toContain(after.trim());
    expect(found.items).toBe(2);
  });
});

describe("R13: hostile list items with code", () => {
  it("a thousand fences and many deeper lines in one item do not stall", () => {
    const text = `- a\n${"```\nx\n```\n".repeat(20_000)}${"  - b\n  c\n".repeat(50_000)}`;
    const start = performance.now();
    parseComment(text, true);
    expect(performance.now() - start).toBeLessThan(2000);
  });

  it("a hundred thousand lines under one sub-bullet do not stall", () => {
    for (const below of ["    y\n", "\n    y\n"]) {
      const text = `- a\n\`\`\`\nx\n\`\`\`\n  - sub\n${below.repeat(100_000)}`;
      const start = performance.now();
      parseComment(text, true);
      expect(performance.now() - start).toBeLessThan(2000);
    }
  });
});

describe("R13: what does not change in list items", () => {
  const items = (text: string, isGlued: boolean) => {
    const [first] = parseComment(text, isGlued);
    return first?.kind === "list" ? first.items.map((item) => item.map(({ kind }) => kind)) : [];
  };

  it("without code, a deeper bullet is one more item, as before", () => {
    expect(items("- a\n  - b", true)).toEqual([["text"], ["text"]]);
  });

  it("outside XML comments, a fence still closes the list", () => {
    expect(parseComment("- a\n```\nx\n```\n- b").map(({ kind }) => kind)).toEqual([
      "list",
      "code",
      "list",
    ]);
  });
});
