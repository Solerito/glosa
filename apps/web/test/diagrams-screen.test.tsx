// @vitest-environment happy-dom
/** La pantalla de diagramas (2.8): lo que se oculta, el título y el foco. */
import type { DiagramGraph, StoredProject } from "@glosa/engine";
import { layoutDiagram } from "@glosa/engine";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DiagramsScreen } from "../src/features/diagrams/diagrams-screen";
import { type Diagram, keepDiagram } from "../src/features/diagrams/session";

vi.mock("../src/project/use-project", () => ({
  projectStore: { layout: vi.fn(() => new Promise(() => {})), cancelLayout: vi.fn() },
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

function show(diagram: Diagram) {
  const project = { model: { modules: [] } } as unknown as StoredProject;
  keepDiagram(project, diagram);
  return render(<DiagramsScreen project={project} />);
}
const drawn = (shown = graph): Diagram => ({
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
    expect(await screen.findByText(/Nada se oculta por tamaño\./)).toBeTruthy();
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
