// @vitest-environment happy-dom
/** Límites de la pantalla de diagramas (2.9): vacíos por filtro, foco y cambios deprisa. */
import type { DiagramGraph, DiagramLayout, StoredProject } from "@glosa/engine";
import { layoutDiagram } from "@glosa/engine";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DiagramsScreen } from "../src/features/diagrams/diagrams-screen";
import type { LayoutOutcome } from "../src/worker/supervisor";

const held: { graph: DiagramGraph; answer: () => void }[] = [];
let hold = false;

vi.mock("../src/project/use-project", () => ({
  projectStore: {
    layout: vi.fn(
      (graph: DiagramGraph) =>
        new Promise<LayoutOutcome>((resolve) => {
          const answer = () =>
            resolve({ status: "done", layout: layoutDiagram(graph) as DiagramLayout });
          if (hold) held.push({ graph, answer });
          else answer();
        }),
    ),
    cancelLayout: vi.fn(),
    diagram: vi.fn(() => new Promise(() => {})),
    cancelDiagram: vi.fn(),
  },
}));

afterEach(() => {
  cleanup();
  hold = false;
  held.length = 0;
  window.history.replaceState(null, "", "#");
});

const span = {
  startLine: 1,
  startColumn: 0,
  endLine: 1,
  endColumn: 1,
  startOffset: 0,
  endOffset: 1,
};

function projectOf(
  paths: string[],
  {
    tests = [] as string[],
    imports = [] as [string, string][],
    functions = [] as [string, string][],
    calls = [] as [string, string][],
  } = {},
) {
  const at = { path: paths[0] ?? "", span };
  const relation = (kind: string, from: string, target: object) => ({
    kind,
    from,
    targets: [target],
    confidence: "exact",
    at,
  });
  const model = {
    name: "tienda",
    modules: paths.map((path) => ({ id: path, path, name: path, language: "typescript" })),
    symbols: functions.map(([name, path]) => ({
      id: name,
      moduleId: path,
      parentId: null,
      kind: "function",
      name,
      qualifiedName: name,
      modifiers: [],
      visibility: "public",
      exported: true,
      signature: `${name}()`,
      doc: null,
      span,
    })),
    relations: [
      ...imports.map(([from, to]) => relation("imports", from, { kind: "module", id: to })),
      ...calls.map(([from, to]) => relation("calls", from, { kind: "symbol", id: to })),
    ],
    files: paths.map((path) => ({
      path,
      isTest: tests.includes(path),
      role: "source",
      status: { kind: "analyzed" },
    })),
    endpoints: [],
    entities: [],
    diagnostics: [],
    facts: { docker: { status: "missing", lookedIn: [] } },
  };
  return { model } as unknown as StoredProject;
}

function show(project: StoredProject, hash = "#vista=diagramas") {
  window.history.replaceState(null, "", hash);
  return render(<DiagramsScreen project={project} />);
}
const settled = () =>
  waitFor(() => expect(screen.getByText(/\d cajas? y \d+ líneas?\./)).toBeTruthy());
const drawing = (name: string) => screen.findByRole("group", { name: `Diagrama de ${name}` });
const withTests = () => screen.queryByRole("button", { name: "Incluir archivos de prueba" });

describe("R14: lo que falta por un filtro se puede quitar", () => {
  it("R14: the only import comes from a test: offers to include the tests", async () => {
    show(
      projectOf(["a.ts", "b.ts", "a.test.ts"], {
        tests: ["a.test.ts"],
        imports: [["a.test.ts", "a.ts"]],
      }),
    );
    await settled();
    expect(await screen.findByText("Ningún archivo importa otro.")).toBeTruthy();
    expect(withTests()).toBeTruthy();
  });

  it("R14: a function called only by tests: offers to include the tests", async () => {
    show(
      projectOf(["a.ts", "a.test.ts"], {
        tests: ["a.test.ts"],
        functions: [
          ["target", "a.ts"],
          ["check", "a.test.ts"],
        ],
        calls: [["check", "target"]],
      }),
      "#vista=diagramas&tipo=llamadas&simbolo=target",
    );
    await settled();
    expect(await screen.findByText(/No se ha visto ninguna llamada directa/)).toBeTruthy();
    expect(withTests()).toBeTruthy();
  });

  it("R14: code only under examples, hidden by the tests filter: offers to include it", async () => {
    show(projectOf(["examples/a.ts", "examples/b.ts"]), "#vista=diagramas&tipo=arquitectura");
    expect(
      await screen.findByText("No hay código ni servicios de Docker que dibujar."),
    ).toBeTruthy();
    expect(withTests()).toBeTruthy();
  });
});

describe("foco tras cada cambio", () => {
  const cyclic = () =>
    projectOf(["a.ts", "b.ts"], {
      imports: [
        ["a.ts", "b.ts"],
        ["b.ts", "a.ts"],
      ],
    });

  it("R15: «Dejar de destacar» goes away without losing the focus", async () => {
    show(cyclic());
    await drawing("dependencias");
    fireEvent.click(await screen.findByRole("button", { name: /^Ciclo de 2 módulos/ }));
    const all = screen.getByRole("button", { name: "Dejar de destacar" });
    all.focus();
    fireEvent.click(all);
    expect(screen.queryByRole("button", { name: "Dejar de destacar" })).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
  });

  it("R15: picking a function from the list does not lose the focus", async () => {
    show(
      projectOf(["a.ts"], {
        functions: [
          ["one", "a.ts"],
          ["two", "a.ts"],
        ],
        calls: [["one", "two"]],
      }),
      "#vista=diagramas&tipo=llamadas",
    );
    const option = await screen.findByRole("button", { name: /^one a\.ts/ });
    option.focus();
    fireEvent.click(option);
    await drawing("llamadas");
    expect(document.activeElement).not.toBe(document.body);
  });

  it("R15: the SVG offered when the PNG fails does not lose the focus", async () => {
    // happy-dom no tiene `getContext`: el PNG falla de verdad.
    URL.createObjectURL = () => "blob:x";
    show(cyclic());
    await drawing("dependencias");
    fireEvent.click(screen.getByRole("button", { name: "Descargar PNG" }));
    await screen.findByText(/no ha podido hacer el PNG/);
    const fallback = screen.getAllByRole("button", { name: "Descargar SVG" })[1] as HTMLElement;
    fallback.focus();
    fireEvent.click(fallback);
    await screen.findByText(/^Descargado: tienda-dependencias\.svg/);
    expect(document.activeElement).not.toBe(document.body);
  });
});

describe("cambiar deprisa", () => {
  it("R2: changing type after choosing a folder does not blame a link", async () => {
    show(projectOf(["src/ui/a.ts", "src/ui/b.ts"], { imports: [["src/ui/a.ts", "src/ui/b.ts"]] }));
    await drawing("dependencias");
    fireEvent.change(screen.getByRole("combobox", { name: "Carpeta" }), {
      target: { value: "src/ui" },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("link", { name: "Entidades" }));
    });
    expect(screen.queryByText(/La carpeta del enlace/)).toBeNull();
  });

  it("R5: with the layouts answering backwards, only the last one is seen", async () => {
    hold = true;
    show(
      projectOf(["a.ts", "b.ts", "c.test.ts"], {
        tests: ["c.test.ts"],
        imports: [["a.ts", "b.ts"]],
      }),
    );
    await waitFor(() => expect(held).toHaveLength(1));
    fireEvent.click(screen.getByRole("checkbox", { name: "Incluir archivos de prueba" }));
    await waitFor(() => expect(held).toHaveLength(2));
    await act(async () => {
      fireEvent.click(screen.getByRole("link", { name: "Arquitectura" }));
    });
    await waitFor(() => expect(held).toHaveLength(3));
    await act(async () => {
      for (const one of [...held].reverse()) one.answer();
    });
    expect(await drawing("arquitectura")).toBeTruthy();
    expect(screen.queryByRole("group", { name: "Diagrama de dependencias" })).toBeNull();
    expect(document.querySelector("[data-stale]")).toBeNull();
  });
});
