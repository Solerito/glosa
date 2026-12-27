// @vitest-environment happy-dom
/** La pantalla de diagramas (2.8): lo que se oculta, el título y el foco. */
import type { DiagramGraph, StoredProject } from "@glosa/engine";
import { layoutDiagram } from "@glosa/engine";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DiagramsScreen } from "../src/features/diagrams/diagrams-screen";
import {
  DEFAULT_CHOICES,
  type Diagram,
  keepDiagram,
  requestFor,
  requestKey,
} from "../src/features/diagrams/session";

vi.mock("../src/project/use-project", () => ({
  projectStore: {
    layout: vi.fn(() => new Promise(() => {})),
    cancelLayout: vi.fn(),
    diagram: vi.fn(() => new Promise(() => {})),
    cancelDiagram: vi.fn(),
  },
}));

beforeEach(() => {
  document.head.innerHTML = "<title>Proyecto · Glosa</title>";
});
afterEach(cleanup);

const module = (id: string) => ({
  id,
  label: id,
  rows: [],
  groupId: null,
  ref: id,
  weight: 1,
  type: "module" as const,
  path: id,
});
const graph: DiagramGraph = {
  kind: "dependencies",
  nodes: [module("a.ts"), module("b.ts")],
  groups: [],
  edges: [
    {
      id: "e0",
      from: "a.ts",
      to: "b.ts",
      kind: "imports",
      confidence: "exact",
      inCycle: false,
      weight: 1,
      label: null,
    },
  ],
  omitted: { nodes: 0, edges: 0 },
};

/** La petición con la que se abre la pantalla. */
const first = requestKey(
  requestFor(
    { kind: "dependencies", folder: null, symbol: null, depth: 2, direction: "both", ignored: [] },
    DEFAULT_CHOICES,
  ) as NonNullable<ReturnType<typeof requestFor>>,
);

function show(diagram: Omit<Diagram, "cycles">) {
  const model = {
    name: "tienda",
    modules: [],
    symbols: [],
    relations: [],
    files: [],
    entities: [],
  };
  const project = { model } as unknown as StoredProject;
  keepDiagram(project, first, { ...diagram, cycles: [] });
  return render(<DiagramsScreen project={project} />);
}
const drawn = (shown = graph): Omit<Diagram, "cycles"> => ({
  graph: shown,
  outcome: { status: "done", layout: layoutDiagram(shown) },
});
const title = () => screen.getByRole("heading", { level: 1, name: "Diagramas" });

describe("DiagramsScreen", () => {
  it("names the tab after the screen", () => {
    show(drawn());
    expect(document.title).toBe("Diagramas · Glosa");
  });

  it("R14: says how many boxes and lines are hidden, or that none is for size", async () => {
    show(drawn({ ...graph, omitted: { nodes: 3, edges: 1 } }));
    expect(await screen.findByText(/Se ocultan 3 cajas y 1 línea\./)).toBeTruthy();
    cleanup();
    show(drawn());
    expect(await screen.findByText(/Ninguna caja ni línea se oculta por tamaño\./)).toBeTruthy();
  });

  it("keeps the focus on the button that swaps the drawing and the table", async () => {
    show(drawn());
    const asTable = await screen.findByRole("button", { name: "Ver como tabla" });
    asTable.focus();
    fireEvent.click(asTable);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Ver el dibujo" }));
    fireEvent.click(document.activeElement as Element);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Ver como tabla" }));
  });

  it("does not lose the focus when «Colocar otra vez» goes away", async () => {
    show({ graph, outcome: { status: "failed", code: "internal" } });
    const again = await screen.findByRole("button", { name: "Colocar otra vez" });
    again.focus();
    fireEvent.click(again);
    expect(screen.queryByRole("button", { name: "Colocar otra vez" })).toBeNull();
    expect(document.activeElement).toBe(title());
  });

  it("does not lose the focus when «Reintentar» goes away", async () => {
    // Un modelo que no se puede leer: preparar el grafo falla.
    render(<DiagramsScreen project={{ model: {} } as unknown as StoredProject} />);
    const retry = await screen.findByRole("button", { name: "Reintentar" });
    retry.focus();
    fireEvent.click(retry);
    expect(document.activeElement).toBe(title());
  });
});

describe("DiagramsScreen: choosing (2.9)", () => {
  afterEach(() => window.history.replaceState(null, "", "#"));
  const at = (hash: string) => window.history.replaceState(null, "", hash);

  it("R1: offers the five types, with what each one shows, and starts with dependencies", () => {
    show(drawn());
    const nav = screen.getByRole("navigation", { name: "Tipo de diagrama" });
    expect([...nav.querySelectorAll("a")].map((link) => link.textContent)).toEqual([
      "Dependencias",
      "Clases",
      "Llamadas",
      "Entidades",
      "Arquitectura",
    ]);
    expect(nav.querySelector("[aria-current]")?.textContent).toBe("Dependencias");
    expect(nav.textContent).toContain("Qué módulo importa a cuál.");
  });

  it("R2: says an unknown type and draws the default one", async () => {
    at("#vista=diagramas&tipo=otro");
    show(drawn());
    expect(screen.getByText(/tipo de diagrama que no existe/)).toBeTruthy();
    expect(await screen.findByRole("group", { name: "Diagrama de dependencias" })).toBeTruthy();
  });

  it("R5: keeps the previous drawing, dimmed, until the new one arrives", async () => {
    at("#vista=diagramas");
    const { container } = show(drawn());
    await screen.findByRole("group", { name: "Diagrama de dependencias" });
    expect(container.querySelector("[data-stale]")).toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: "Enseñar paquetes externos" }));
    expect(container.querySelector("[data-stale]")).toBeTruthy();
    expect(screen.getByRole("group", { name: "Diagrama de dependencias" })).toBeTruthy();
    expect(screen.getByText("Preparando el diagrama nuevo…")).toBeTruthy();
  });
});
