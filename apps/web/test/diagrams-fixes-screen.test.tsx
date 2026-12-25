// @vitest-environment happy-dom
/** Las correcciones de la revisión de la 2.9 que se ven: foco, marcas, filtros y exportación. */
import type { DiagramGraph, DiagramLayout, StoredProject } from "@glosa/engine";
import { buildDiagram, layoutDiagram, renderMermaid } from "@glosa/engine";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DiagramsScreen } from "../src/features/diagrams/diagrams-screen";
import { loadFunctions } from "../src/features/diagrams/functions";
import { drawPng } from "../src/features/diagrams/png";
import { saveFile } from "../src/project/download";
import type { LayoutOutcome } from "../src/worker/supervisor";

vi.mock("../src/project/use-project", () => ({
  projectStore: {
    layout: vi.fn(
      async (graph: DiagramGraph): Promise<LayoutOutcome> => ({
        status: "done",
        layout: layoutDiagram(graph) as DiagramLayout,
      }),
    ),
    cancelLayout: vi.fn(),
    diagram: vi.fn(() => new Promise(() => {})),
    cancelDiagram: vi.fn(),
  },
}));
vi.mock("../src/project/download", () => ({ saveFile: vi.fn() }));
vi.mock("../src/features/diagrams/functions", async (original) => {
  const real = await original<typeof import("../src/features/diagrams/functions")>();
  return { ...real, loadFunctions: vi.fn(real.loadFunctions) };
});
vi.mock("../src/features/diagrams/png", async (original) => {
  const real = await original<typeof import("../src/features/diagrams/png")>();
  return { ...real, drawPng: vi.fn(real.drawPng) };
});

beforeEach(() => {
  vi.mocked(saveFile).mockClear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "#");
});

const span = (at = 0) => ({
  startLine: 1,
  startColumn: 0,
  endLine: 1,
  endColumn: 1,
  startOffset: at,
  endOffset: at + 1,
});

function projectOf(
  paths: string[],
  {
    imports = [] as [string, string, string?][],
    functions = [] as [string, string, string?][],
    calls = [] as [string, string][],
    tests = [] as string[],
  } = {},
) {
  const at = { path: paths[0] ?? "", span: span() };
  const relation = (kind: string, from: string, target: object, confidence = "exact") => ({
    kind,
    from,
    targets: [target],
    confidence,
    at,
  });
  const model = {
    name: "tienda",
    modules: paths.map((path) => ({ id: path, path, name: path, language: "typescript" })),
    // `id`, archivo y nombre: dos con el mismo nombre son sobrecargas.
    symbols: functions.map(([id, path, name], i) => ({
      id,
      moduleId: path,
      parentId: null,
      kind: "function",
      name: name ?? id,
      qualifiedName: name ?? id,
      modifiers: [],
      visibility: "public",
      exported: true,
      signature: `${name ?? id}()`,
      doc: null,
      span: span(i),
    })),
    relations: [
      ...imports.map(([from, to, how]) =>
        relation("imports", from, { kind: "module", id: to }, how),
      ),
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
    facts: { docker: { status: "missing", lookedIn: [] } },
  };
  return { model } as unknown as StoredProject;
}

const CYCLE: [string, string][] = [
  ["lib/a.ts", "lib/b.ts"],
  ["lib/b.ts", "lib/a.ts"],
];
const cyclic = () => projectOf(["lib/a.ts", "lib/b.ts", "src/c.ts"], { imports: CYCLE });

function show(project: StoredProject, hash = "#vista=diagramas") {
  window.history.replaceState(null, "", hash);
  return render(<DiagramsScreen project={project} />);
}
const drawing = (name = "dependencias") =>
  screen.findByRole("group", { name: `Diagrama de ${name}` });
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const notLost = () => expect(document.activeElement).not.toBe(document.body);

describe("cycles", () => {
  it("R8: with a folder, tells «none passes through it» from «there is none»", async () => {
    show(cyclic(), "#vista=diagramas&carpeta=src");
    expect(
      await screen.findByText("Ningún ciclo pasa por esta carpeta; en el proyecto hay 1."),
    ).toBeTruthy();
  });

  it("R8: says there is none, without the tests and without the possible imports", async () => {
    show(
      projectOf(["a.ts", "b.ts", "a.test.ts"], {
        tests: ["a.test.ts"],
        imports: [["a.ts", "b.ts", "ambiguous"]],
      }),
    );
    expect(await screen.findByText(/^Sin contar las pruebas, no hay ciclos/)).toBeTruthy();
    expect(screen.getByText("Los imports posibles no cuentan para los ciclos.")).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox", { name: "Incluir archivos de prueba" }));
    expect(await screen.findByText(/^No hay ciclos/)).toBeTruthy();
  });

  it("R9: explains what a possible line is only when there is one", async () => {
    show(projectOf(["a.ts", "b.ts"], { imports: [["a.ts", "b.ts", "ambiguous"]] }));
    expect(await screen.findByText(/^Las líneas discontinuas son posibles/)).toBeTruthy();
    cleanup();
    show(projectOf(["c.ts", "d.ts"], { imports: [["c.ts", "d.ts"]] }));
    await drawing();
    expect(screen.queryByText(/^Las líneas discontinuas/)).toBeNull();
  });
});

describe("calls", () => {
  const project = () =>
    projectOf(["a.ts"], {
      functions: [
        ["first", "a.ts", "run"],
        ["second", "a.ts", "run"],
        ["other", "a.ts"],
      ],
      calls: [["first", "other"]],
    });

  it("R4: marks the function it starts from, also from another of its overloads", async () => {
    show(project(), "#vista=diagramas&tipo=llamadas&simbolo=second");
    await drawing("llamadas");
    const origin = screen.getByRole("link", { name: /^Función run\..* Función de partida\.$/ });
    expect(origin.querySelector(".dg-origin")).toBeTruthy();
    expect(screen.getByRole("link", { name: /^Función other\./ }).querySelector(".dg-origin")).toBe(
      null,
    );
    expect(screen.getByText("Doble borde: la función de partida.")).toBeTruthy();
  });

  it("R4: a link to something that is not a function does not say it is not in the project", () => {
    const owner = project();
    Object.assign(owner.model.symbols[2] as object, { kind: "class" });
    show(owner, "#vista=diagramas&tipo=llamadas&simbolo=other");
    expect(screen.getByText(/no apunta a una función ni a un método/)).toBeTruthy();
  });

  it("R15: retrying the list of functions does not lose the focus", async () => {
    vi.mocked(loadFunctions).mockRejectedValueOnce(new Error("functions"));
    show(project(), "#vista=diagramas&tipo=llamadas");
    const retry = await screen.findByRole("button", { name: "Reintentar" });
    retry.focus();
    await act(async () => {
      fireEvent.click(retry);
    });
    expect(screen.queryByRole("button", { name: "Reintentar" })).toBeNull();
    notLost();
  });

  it("R14: functions only in tests are said so, and can be included", async () => {
    show(
      projectOf(["a.test.ts"], {
        tests: ["a.test.ts"],
        functions: [["one", "a.test.ts"]],
        calls: [["one", "one"]],
      }),
      "#vista=diagramas&tipo=llamadas",
    );
    expect(await screen.findByText(/están en archivos de prueba/)).toBeTruthy();
    expect(screen.queryByText("No hay funciones ni métodos que dibujar.")).toBeNull();
    const include = screen.getByRole("button", { name: "Incluir archivos de prueba" });
    include.focus();
    fireEvent.click(include);
    expect(await screen.findByRole("button", { name: /^one a\.test\.ts/ })).toBeTruthy();
    notLost();
  });
});

describe("empty diagrams", () => {
  it("R5: are announced by a region that is always there", async () => {
    show(projectOf(["a.ts", "b.ts"], {}));
    const text = await screen.findByText("Ningún archivo importa otro.");
    expect(text.closest("[role=status]")).toBeTruthy();
  });
});

describe("navigation between types", () => {
  it("R2: the folder travels only to a type that has it", () => {
    show(cyclic(), "#vista=diagramas&carpeta=lib");
    const href = (name: string) => screen.getByRole("link", { name }).getAttribute("href");
    expect(href("Clases")).toContain("carpeta=lib");
    expect(href("Entidades")).not.toContain("carpeta");
    expect(href("Llamadas")).not.toContain("carpeta");
  });

  it("R2: the link of the current type keeps the function", () => {
    show(
      projectOf(["a.ts"], { functions: [["one", "a.ts"]] }),
      "#vista=diagramas&tipo=llamadas&simbolo=one",
    );
    expect(screen.getByRole("link", { name: "Llamadas" }).getAttribute("href")).toContain(
      "simbolo=one",
    );
  });
});

describe("filters", () => {
  const narrow = () =>
    vi.stubGlobal(
      "matchMedia",
      () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) as never,
    );
  const summary = () => screen.getByText(/^Filtros:/);
  const folded = () => !summary().closest("details")?.open;

  it("R15: start folded in narrow, and say how many are set", async () => {
    narrow();
    show(cyclic(), "#vista=diagramas&carpeta=lib");
    expect(folded()).toBe(true);
    expect(summary().textContent).toBe("Filtros: 1 puesto");
    fireEvent.click(screen.getByRole("checkbox", { name: "Incluir archivos de prueba" }));
    expect(summary().textContent).toBe("Filtros: 2 puestos");
  });

  it("R15: are open in wide", () => {
    show(cyclic());
    expect(folded()).toBe(false);
    expect(summary().textContent).toBe("Filtros: ninguno puesto");
  });
});

describe("drawing", () => {
  it("R5: keeps the visited box through a filter", async () => {
    show(cyclic());
    await drawing();
    const box = () => screen.getByRole("link", { name: /^Módulo lib\/b\.ts\./ });
    act(() => box().focus());
    expect(box().getAttribute("tabindex")).toBe("0");
    fireEvent.click(screen.getByRole("checkbox", { name: "Incluir archivos de prueba" }));
    await waitFor(() => expect(document.querySelector("[data-stale]")).toBeNull());
    expect(box().getAttribute("tabindex")).toBe("0");
  });

  it("does not say a new diagram is being prepared when placing the same one again", async () => {
    const { projectStore } = await import("../src/project/use-project");
    vi.mocked(projectStore.layout)
      .mockResolvedValueOnce({ status: "failed", code: "internal" })
      .mockReturnValueOnce(new Promise(() => {}));
    show(cyclic());
    fireEvent.click(await screen.findByRole("button", { name: "Colocar otra vez" }));
    expect(screen.queryByText("Preparando el diagrama nuevo…")).toBeNull();
    expect(screen.getByText("Colocando el diagrama…")).toBeTruthy();
  });
});

describe("taking it away", () => {
  const written = () => vi.mocked(saveFile).mock.calls.map(([name]) => name);
  const settled = () => act(() => new Promise((resolve) => setTimeout(resolve)));
  const click = async (name: string) => {
    press(name);
    await settled();
  };

  it("R10: the Mermaid file is what `renderMermaid` writes", async () => {
    const project = cyclic();
    show(project);
    await drawing();
    await click("Descargar Mermaid");
    await waitFor(() => expect(written()).toEqual(["tienda-dependencias.mmd"]));
    const graph = buildDiagram(project.model, {
      kind: "dependencies",
      folder: null,
      tests: false,
      external: false,
      groups: new Map(),
    });
    const bytes = vi.mocked(saveFile).mock.calls[0]?.[2] as Uint8Array;
    expect(new TextDecoder().decode(bytes)).toBe(renderMermaid(graph));
  });

  it("R13: twice is one file, but another theme or drawing is another", async () => {
    show(cyclic());
    await drawing();
    await click("Descargar SVG");
    await click("Descargar SVG");
    await waitFor(() => expect(written()).toHaveLength(1));
    fireEvent.click(screen.getByRole("radio", { name: "Oscuro" }));
    await click("Descargar SVG");
    await waitFor(() => expect(written()).toHaveLength(2));
    fireEvent.click(screen.getByRole("checkbox", { name: "Incluir archivos de prueba" }));
    await waitFor(() => expect(document.querySelector("[data-stale]")).toBeNull());
    await click("Descargar SVG");
    await waitFor(() => expect(written()).toHaveLength(3));
  });

  it("R13: a slow PNG does not give two files", async () => {
    let finish = () => {};
    vi.mocked(drawPng).mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = () =>
            resolve({ bytes: new Uint8Array(1), width: 1, height: 1, scale: 2, reduced: false });
        }),
    );
    const start = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(start);
    show(cyclic());
    await drawing();
    await click("Descargar PNG");
    clock.mockReturnValue(start + 5000);
    await click("Descargar PNG");
    expect(vi.mocked(drawPng)).toHaveBeenCalledTimes(1);
    await act(async () => finish());
    await waitFor(() => expect(written()).toHaveLength(1));
    vi.mocked(drawPng).mockReset();
  });

  it("R11: says when the PNG has had to be smaller", async () => {
    vi.mocked(drawPng).mockResolvedValueOnce({
      bytes: new Uint8Array(1),
      width: 8192,
      height: 100,
      scale: 1.25,
      reduced: true,
    });
    show(cyclic());
    await drawing();
    await click("Descargar PNG");
    expect(await screen.findByText(/se ha hecho a 1,25 veces, 8\.?192 × 100/)).toBeTruthy();
  });

  it("forgets «Descargado» and «copiado» with another drawing", async () => {
    vi.stubGlobal("navigator", { clipboard: { writeText: async () => {} } });
    show(cyclic());
    await drawing();
    await click("Descargar Mermaid");
    await click("Copiar Mermaid");
    expect(await screen.findByText(/^Descargado: /)).toBeTruthy();
    expect(await screen.findByText("Mermaid copiado.")).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox", { name: "Incluir archivos de prueba" }));
    await waitFor(() => expect(screen.queryByText(/^Descargado: /)).toBeNull());
    expect(screen.queryByText("Mermaid copiado.")).toBeNull();
  });

  it("says when the Mermaid cannot be saved", async () => {
    vi.mocked(saveFile).mockImplementationOnce(() => {
      throw new Error("save");
    });
    show(cyclic());
    await drawing();
    await click("Descargar Mermaid");
    expect(await screen.findByText("No se ha podido escribir el Mermaid.")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Descargar SVG" })).toHaveLength(1);
  });

  it("R11: a canvas that paints nothing is a failure, not an empty image", async () => {
    vi.stubGlobal(
      "Path2D",
      class {
        roundRect() {}
      },
    );
    const nothing = () => {};
    const context = {
      scale: nothing,
      translate: nothing,
      fill: nothing,
      stroke: nothing,
      setLineDash: nothing,
      fillText: nothing,
      save: nothing,
      restore: nothing,
      beginPath: nothing,
      rect: nothing,
      clip: nothing,
      getImageData: () => ({ data: new Uint8Array(4) }),
    };
    const create = document.createElement.bind(document);
    vi.spyOn(document, "createElement").mockImplementation((tag: string) => {
      const element = create(tag);
      if (tag === "canvas") {
        Object.assign(element, {
          getContext: () => context,
          toBlob: (done: (blob: Blob) => void) => done(new Blob(["x"])),
        });
      }
      return element;
    });
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"></svg>';
    await expect(drawPng(svg)).rejects.toThrow("canvas");
    context.getImageData = () => ({ data: new Uint8Array([1, 1, 1, 255]) });
    await expect(drawPng(svg)).resolves.toMatchObject({ width: 20 });
  });
});

describe("names of the boxes", () => {
  const long = `${"carpeta".repeat(12)}/${"nombre".repeat(12)}.ts`;

  it("start with what is seen, cut or not, and keep the whole text", async () => {
    show(projectOf([long, "b.ts"], { imports: [[long, "b.ts"]] }));
    await drawing();
    for (const box of screen.getAllByRole("link", { name: /^Módulo / })) {
      const seen = [...box.querySelectorAll("text")].map((text) => text.textContent).join(" ");
      expect(box.getAttribute("aria-label")?.startsWith(seen)).toBe(true);
    }
    const cut = screen.getByRole("link", { name: /Sin cortar: / });
    expect(cut.getAttribute("aria-label")).toContain(long);
    expect(screen.getByRole("link", { name: /^Módulo b\.ts\./ })).toBeTruthy();
  });
});

describe("redraws and regions", () => {
  it("R8: scrolls to the drawing when a cycle is chosen, not on each redraw", async () => {
    const scrolled = vi.fn();
    const before = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: Element) {
      if (this.classList.contains("dg-canvas")) scrolled();
    };
    try {
      show(cyclic());
      await drawing();
      press(/^Ciclo de 2 módulos/);
      expect(scrolled).toHaveBeenCalledTimes(1);
      fireEvent.click(screen.getByRole("checkbox", { name: "Enseñar paquetes externos" }));
      await waitFor(() => expect(document.querySelector("[data-stale]")).toBeNull());
      await act(() => new Promise((resolve) => setTimeout(resolve)));
      expect(scrolled).toHaveBeenCalledTimes(1);
    } finally {
      Element.prototype.scrollIntoView = before;
    }
  });

  it("keeps its live regions in the page while they are empty", async () => {
    show(cyclic());
    await drawing();
    const regions = [...document.querySelectorAll("[role=status], [role=alert]")];
    expect(regions.length).toBeGreaterThan(3);
    expect(regions.filter((one) => one.classList.contains("empty:hidden"))).toEqual([]);
  });
});

describe("PNG: what cannot be read or painted", () => {
  const svg = (inside: string) =>
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">${inside}</svg>`;

  it("fails with something it does not know", async () => {
    await expect(drawPng(svg("<circle r='1'/>"))).rejects.toThrow("svg");
  });

  it("fails when the parser says it could not read it, inside a good looking `svg`", async () => {
    const real = new DOMParser();
    vi.stubGlobal(
      "DOMParser",
      class {
        parseFromString() {
          const parsed = real.parseFromString(svg(""), "image/svg+xml");
          return Object.assign(parsed, { getElementsByTagName: () => [parsed.documentElement] });
        }
      },
    );
    await expect(drawPng(svg(""))).rejects.toThrow("svg");
  });
});
