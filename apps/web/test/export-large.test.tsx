// @vitest-environment happy-dom
/** El aviso de proyecto grande de la pantalla de exportar (1.12). */
import type { StoredProject } from "@glosa/engine";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Export, LARGE_MODULES, LARGE_SYMBOLS } from "../src/components/screens/export";

const reference = vi.hoisted(() => ({ modules: 0 }));
vi.mock("../src/components/screens/reference", () => ({
  useReference: () => ({
    data: {
      files: new Map(
        Array.from({ length: reference.modules }, (_, at) => [`${at}`, { module: 1 }]),
      ),
    },
    failed: false,
    retry: () => {},
  }),
}));

afterEach(cleanup);

describe("large project warning", () => {
  it.each([
    [LARGE_MODULES - 1, LARGE_SYMBOLS - 1, false],
    [LARGE_MODULES, 0, true],
    [1, LARGE_SYMBOLS, true],
  ])("R1 with %i modules and %i symbols: %s", (modules, symbols, warns) => {
    reference.modules = modules;
    const project = {
      model: { name: "grande", symbols: { length: symbols }, endpoints: [] },
    } as unknown as StoredProject;

    render(<Export project={project} target={null} />);

    expect(screen.queryByText(/Es un proyecto grande/) !== null).toBe(warns);
  });
});
