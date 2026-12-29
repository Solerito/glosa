// @vitest-environment happy-dom
/** Correcciones de la revisión de los arreglos de referencia, textos, buscador y memoria (3.9). */
import {
  analyzeProject,
  buildReference,
  createCodeParser,
  createSectionRenderer,
  languageAdapters,
  openInput,
  type StoredProject,
} from "@glosa/engine";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { nodeHost } from "../../../packages/engine/test/node-host";
import { ModuleView } from "../src/components/reference/module";
import { SymbolView } from "../src/components/reference/symbol";
import { Coverage } from "../src/components/screens/coverage";
import { SearchDialog } from "../src/components/search-dialog";
import { summaryOf } from "../src/project/docs";
import { indexReference, type ReferenceData } from "../src/project/reference";
import { createProjectStore } from "../src/project/store";
import type { ProjectStorage } from "../src/storage/projects";
import { diagramTexts } from "../src/texts/es-diagrams";
import { coverageTexts, summaryTexts } from "../src/texts/es-project";
import { createHandler, sha256 } from "../src/worker/handler";
import type { Supervisor } from "../src/worker/supervisor";

/** Cuántas veces falla a continuación la carga de la referencia. */
const failures = vi.hoisted(() => ({ left: 0 }));
vi.mock("../src/project/reference", async (original) => {
  const real = await original<typeof import("../src/project/reference")>();
  return {
    ...real,
    loadReference: (project: StoredProject) =>
      failures.left-- > 0 ? Promise.reject(new Error("sin red")) : real.loadReference(project),
  };
});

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

function entryOf(data: ReferenceData, name: string) {
  const found = [...data.symbols.values()].find(
    ({ symbol }) => symbol.declarations[0]?.qualifiedName === name,
  );
  if (!found) throw new Error(name);
  return found;
}

const showSymbol = ({ project, data }: Analyzed, name: string) =>
  render(<SymbolView project={project} data={data} entry={entryOf(data, name)} />);

function showModule({ project, data }: Analyzed, path: string) {
  const file = data.files.get(path);
  if (!file) throw new Error(path);
  return render(<ModuleView project={project} data={data} file={file} line={null} />);
}

/** Las filas de la lista de símbolos, sin el código de abajo. */
const rows = () => document.querySelector("ul.bg-leaf")?.textContent ?? "";

describe("3.9 round: the line that goes with a name", () => {
  const long = "palabra ".repeat(60).trim();

  it("takes only the first paragraph of a description without summary", async () => {
    const analyzed = await analyze({
      "A.cs": `namespace N;
/// <remarks>
/// <para>Primer párrafo.</para>
/// <para>Segundo párrafo.</para>
/// <code>
/// var x = 1;
/// </code>
/// </remarks>
public class A {}
`,
      "b.ts":
        "/**\n * @remarks Uno de dos.\n *\n * Dos de dos.\n *\n * ```ts\n * f();\n * ```\n */\nexport function f() {}\n",
    });
    showModule(analyzed, "A.cs");
    expect(rows()).toContain("Primer párrafo.");
    expect(rows()).not.toContain("Segundo párrafo.");
    expect(rows()).not.toContain("```");
    cleanup();
    showModule(analyzed, "b.ts");
    expect(rows()).toContain("Uno de dos.");
    expect(rows()).not.toContain("Dos de dos.");
    expect(rows()).not.toContain("```");
  });

  it("cuts a long one, and says so with an ellipsis", async () => {
    const analyzed = await analyze({
      "a.ts": `/** @remarks ${long} */\nexport function f() {}\n`,
    });
    const line = summaryOf(entryOf(analyzed.data, "f").symbol.declarations);
    expect(line.length).toBeLessThanOrEqual(201);
    expect(line.endsWith("…")).toBe(true);
  });

  it("with only a block of code, shows its first line and no fence", async () => {
    const analyzed = await analyze({
      "a.ts": "/**\n * @remarks\n * ```ts\n * f();\n * g();\n * ```\n */\nexport function f() {}\n",
    });
    expect(summaryOf(entryOf(analyzed.data, "f").symbol.declarations)).toBe("f();");
  });
});

describe("3.9 round: the card", () => {
  it("names once an overload that is deprecated and described", async () => {
    const analyzed = await analyze({
      "a.ts": `/** Abre por nombre. */
export function open(name: string): void;
/**
 * Abre por número.
 * @deprecated usa el nombre
 */
export function open(id: number): void;
export function open(key: unknown): void {}
`,
    });
    showSymbol(analyzed, "open");
    const named = (name: string) => screen.queryAllByRole("heading", { level: 3, name });
    // Uno en la descripción, uno en los parámetros y uno en lo que devuelve.
    expect(named("export function open(id: number): void")).toHaveLength(3);
    const [heading] = named("export function open(id: number): void");
    const block = heading?.parentElement?.textContent ?? "";
    expect(block).toContain("Obsoleto: usa el nombre");
    expect(block).toContain("Abre por número.");
  });

  it("leaves the tag of an inherited comment untranslated", async () => {
    const analyzed = await analyze({
      "a.ts": "export class Box {\n  /** @inheritDoc */\n  g() {}\n}\n",
      "C.cs": "namespace N;\npublic class C {\n  /// <inheritdoc/>\n  public void M() {}\n}\n",
    });
    for (const [name, tag, parent] of [
      ["Box.g", "@inheritDoc", "Box"],
      ["C.M", "<inheritdoc/>", "C"],
    ] as const) {
      for (const shown of [name, parent]) {
        showSymbol(analyzed, shown);
        const found = screen.getByText(tag, { selector: "span" });
        expect(found.getAttribute("translate"), shown).toBe("no");
        expect(document.body.textContent).toContain(`Hereda la documentación (${tag}).`);
        cleanup();
      }
    }
  });
});

describe("3.9 round: coverage of a cut analysis", () => {
  it("says that it is partial and does not claim that everything is documented", async () => {
    const analyzed = await analyze({ "a.ts": "/** A. */\nexport const a = 1;\n" });
    const { model } = analyzed.project;
    const cut: StoredProject = {
      ...analyzed.project,
      model: {
        ...model,
        diagnostics: [
          {
            code: "limit-reached",
            severity: "warning",
            params: { limit: "total-time" },
            at: null,
          },
        ],
      },
    };
    render(<Coverage project={cut} />);
    expect(document.body.textContent).toContain(summaryTexts.truncated);
    expect(screen.queryByText(coverageTexts.complete)).toBeNull();
    expect(screen.getByText(coverageTexts.completeRead)).toBeTruthy();
  });
});

describe("3.9 round: texts", () => {
  it("a lone function is not spoken of as the one passed around", () => {
    expect(diagramTexts.directOnly).toBe("Pasar una función como valor no cuenta como llamada.");
  });
});

describe("3.9 round: the search without the reference", () => {
  it("builds the index again once the reference can be loaded", async () => {
    const { project } = await analyze({
      "a.ts": "/** @fileoverview Cuadra la contabilidad. */\n\nexport const a = 1;\n",
    });
    const user = userEvent.setup();
    const search = async () => {
      render(<SearchDialog project={project} onClose={() => {}} />);
      await user.type(screen.getByRole("combobox"), "contabilidad");
      const status = () => screen.getByRole("status").textContent;
      await waitFor(() => expect(status()).toMatch(/resultado|coincide/i), { timeout: 5000 });
      const found = screen.queryAllByRole("option").length;
      cleanup();
      return found;
    };
    failures.left = 1;
    expect(await search()).toBe(0);
    expect(await search()).toBe(1);
  });
});

describe("3.9 round: what is kept in memory", () => {
  const full = () => Promise.resolve({ ok: false as const, reason: "quota" as const });

  /** Cada guardado queda pendiente hasta que la prueba lo resuelve. */
  function memory() {
    let next = 0;
    const saves: ((ok: boolean) => void)[] = [];
    const supervisor = {
      open: () => Promise.resolve({ status: "done", inventory: {} }),
      analyze: () =>
        Promise.resolve({ status: "done", project: { model: {}, sources: [] }, restarts: 0 }),
      cancel: () => {},
      cancelExport: () => {},
      forgetDiagram: () => {},
      progress: () => ({ avoided: [] }),
    } as unknown as Supervisor;
    const storage = {
      newId: () => `id-${++next}`,
      save: () =>
        new Promise((resolve) => {
          saves.push((ok) => resolve(ok ? { ok: true } : full()));
        }),
    } as unknown as ProjectStorage;
    const store = createProjectStore(() => supervisor, storage);
    const open = () => store.open("zip", () => Promise.resolve({} as never));
    const analyzed = async () => {
      await open();
      const before = saves.length;
      await store.analyze();
      await vi.waitFor(() => expect(saves).toHaveLength(before + 1));
      return store.getOwner() as number;
    };
    const finish = async (at: number, ok: boolean) => {
      (saves[at] as (ok: boolean) => void)(ok);
      await new Promise((resolve) => setTimeout(resolve, 10));
    };
    return { store, open, analyzed, finish };
  }

  it("while the newer one is saving, both can be reached", async () => {
    const { store, open, analyzed, finish } = memory();
    const first = await analyzed();
    await finish(0, false);
    const second = await analyzed();
    await open();
    expect(store.holds(first)).toBe(true);
    expect(store.holds(second)).toBe(true);
    store.follow("id-2", second);
    expect(store.getOwner()).toBe(second);
    expect(store.getSave()).toBe("saving");
    expect(store.holds(first)).toBe(true);
    await finish(1, true);
    expect(store.getSave()).toBe("saved");
  });

  it("if the newer one is not saved either, it takes the place", async () => {
    const { store, open, analyzed, finish } = memory();
    const first = await analyzed();
    await finish(0, false);
    const second = await analyzed();
    await open();
    await finish(1, false);
    expect(store.holds(second)).toBe(true);
    expect(store.holds(first)).toBe(false);
  });

  it("two still saving: the one that fails is kept, whichever it is", async () => {
    const { store, open, analyzed, finish } = memory();
    const first = await analyzed();
    const second = await analyzed();
    await open();
    await finish(1, true);
    await finish(0, false);
    expect(store.holds(first)).toBe(true);
    expect(store.holds(second)).toBe(false);
  });
});

describe("3.9 round: a file that cannot be read", () => {
  /** Un `.gitignore` que falla `times` veces antes de leerse; sin `times`, ya no está. */
  function file(times = Number.POSITIVE_INFINITY) {
    const state = { reads: 0, read: false };
    const data = {
      size: 0,
      arrayBuffer: () => {
        state.reads += 1;
        if (state.reads <= times) {
          return Promise.reject(new DOMException("no está", "NotFoundError"));
        }
        state.read = true;
        return Promise.resolve(new ArrayBuffer(0));
      },
    };
    return { state, data };
  }

  async function inventory(files: ReturnType<typeof file>[]) {
    const handle = createHandler({
      parser: createCodeParser(nodeHost),
      post: () => {},
      now: () => 0,
      hash: sha256,
    });
    await handle({
      type: "inventory",
      jobId: "1:1",
      input: {
        kind: "files",
        origin: { kind: "folder", folderName: "demo" },
        files: files.map(({ data }, at) => ({ path: `d${at}/.gitignore`, data })),
        omittedFolders: [],
      },
    });
  }

  const gone = () => [file(), file(), file()];

  it("after three given up, one that fails 13 times in a row is still read", async () => {
    const flaky = file(13);
    await inventory([...gone(), flaky]);
    expect(flaky.state).toEqual({ reads: 14, read: true });
  });

  it("after a good read, the next one has its 40 tries again", async () => {
    const last = file();
    await inventory([...gone(), file(0), last]);
    expect(last.state.reads).toBe(40);
  });
});
