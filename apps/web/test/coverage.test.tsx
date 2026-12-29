// @vitest-environment happy-dom
import type { CoverageReport, StoredProject } from "@glosa/engine";
import { cleanup, render, screen, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { Coverage } from "../src/components/screens/coverage";
import { percentOf, sortModules } from "../src/project/coverage";

afterEach(cleanup);

/** `total` símbolos en un módulo, con los `documented` primeros ya documentados. */
function project(total: number, documented: number): StoredProject {
  const symbols = Array.from({ length: total }, (_, at) => ({
    id: `s${at}`,
    moduleId: "m",
    qualifiedName: `fn${at}`,
    kind: "function",
  }));
  const coverage: CoverageReport = {
    documented,
    total,
    byModule: total === 0 ? [] : [{ moduleId: "m", documented, total }],
    missing: symbols
      .slice(documented)
      .map(({ id }) => ({ symbolId: id, importance: 3, reasons: ["exported", "called"] })),
  };
  const modules = [{ id: "m", path: "a.ts" }];
  const model = { name: "demo", files: [], modules, symbols, coverage, diagnostics: [] };
  return { model, sources: [] } as unknown as StoredProject;
}

const rows = () => document.querySelectorAll("ul > li").length;

describe("percentOf", () => {
  it("R9 never rounds up to 100 nor down to 0", () => {
    expect(percentOf(0, 0)).toBeNull();
    expect(percentOf(0, 5)).toBe(0);
    expect(percentOf(1, 1000)).toBe(1);
    expect(percentOf(999, 1000)).toBe(99);
    expect(percentOf(5, 5)).toBe(100);
  });
});

describe("Coverage", () => {
  it("R9 says there is nothing to count instead of a percentage", () => {
    render(<Coverage project={project(0, 0)} />);
    expect(screen.getByText("No hay nada público que documentar.")).toBeTruthy();
    expect(document.body.textContent).not.toContain("%");
  });

  it("R9 says everything public is documented", () => {
    render(<Coverage project={project(1, 1)} />);
    expect(screen.getByText("Todo lo público está documentado")).toBeTruthy();
  });

  it("R7 shows the count, the module table and the reasons in words", () => {
    render(<Coverage project={project(120, 34)} />);
    expect(screen.getByText("28 % documentado: 34 de 120.")).toBeTruthy();
    expect(within(screen.getByRole("table")).getByText("34 de 120")).toBeTruthy();
    expect(
      screen.getAllByText("Importa porque se exporta y se llama desde otras partes.", {
        exact: false,
      }).length,
    ).toBeGreaterThan(0);
    const link = screen.getByRole("link", { name: "fn34" });
    expect(link.getAttribute("href")).toBe("#vista=referencia&simbolo=s34");
  });

  it("R8 shows 100 rows without a button and 101 with one", async () => {
    render(<Coverage project={project(100, 0)} />);
    expect(rows()).toBe(100);
    expect(screen.queryByRole("button", { name: /Ver más/ })).toBeNull();
    cleanup();
    render(<Coverage project={project(101, 0)} />);
    expect(rows()).toBe(100);
    await userEvent.click(screen.getByRole("button", { name: "Ver más (quedan 1)" }));
    expect(rows()).toBe(101);
  });

  it("R7 sorts by name and by percentage", () => {
    const row = (path: string, documented: number) => ({
      path,
      documented,
      total: 4,
      percent: documented * 25,
    });
    const list = [row("b", 1), row("a", 3), row("c", 1)];
    const paths = (key: "path" | "percent", descending: boolean) =>
      sortModules(list, { key, descending }).map((item) => item.path);
    expect(paths("path", false)).toEqual(["a", "b", "c"]);
    expect(paths("path", true)).toEqual(["c", "b", "a"]);
    expect(paths("percent", false)).toEqual(["b", "c", "a"]);
    expect(paths("percent", true)).toEqual(["a", "b", "c"]);
  });
});
