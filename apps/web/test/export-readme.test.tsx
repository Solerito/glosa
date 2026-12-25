// @vitest-environment happy-dom
/** El README dentro de Exportar (R15 de la 2.4): lo que se avisa y lo que no se puede tocar. */
import type { StoredProject } from "@glosa/engine";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Export } from "../src/components/screens/export";
import { loadSession } from "../src/features/readme/session";

const world = vi.hoisted(() => ({
  exported: { status: "idle" } as object,
  read: async (_id: string): Promise<unknown> => undefined,
}));
vi.mock("../src/components/screens/reference", () => ({
  useReference: () => ({ data: { files: new Map() }, failed: false, retry: () => {} }),
}));
vi.mock("../src/project/use-project", async (original) => ({
  ...(await original<object>()),
  useExport: () => world.exported,
}));
vi.mock("../src/storage/projects", async (original) => ({
  ...(await original<object>()),
  readDraft: (id: string) => world.read(id),
  saveDraft: async () => true,
}));

afterEach(() => {
  cleanup();
  world.exported = { status: "idle" };
  world.read = async () => undefined;
});

const KEY = `ghp_${"a1B2c3D4e5F6g7H8i9J0".repeat(2).slice(0, 36)}`;
const missing = { status: "missing", lookedIn: [] };
function project(readme: string | null) {
  const found = { status: "found", value: "README.md", sources: [] };
  const facts = new Proxy(readme === null ? {} : { existingReadme: found }, {
    get: (target, key) => (target as Record<string | symbol, unknown>)[key] ?? missing,
  });
  const model = {
    name: "demo",
    files: [],
    modules: [],
    symbols: [],
    relations: [],
    endpoints: [],
    entities: [],
    diagnostics: [],
    facts,
  };
  const sources = readme === null ? [] : [["README.md", readme]];
  return { model, sources } as unknown as StoredProject;
}

const box = () => screen.findByRole<HTMLInputElement>("checkbox", { name: /Incluir/ });
const WARNING = /lleva algo que parece una clave/;

describe("R15: the README in the zip", () => {
  it("warns when yours carries what looks like a key, and only while it goes in", async () => {
    render(<Export project={project(`# Mío\n\n${KEY}\n`)} target={null} />);
    const include = await box();
    expect(screen.getByText(WARNING)).toBeTruthy();
    await userEvent.click(include);
    expect(screen.queryByText(WARNING)).toBeNull();
  });

  it("warns about a key typed by hand in the editor", async () => {
    const stored = project(null);
    const session = await loadSession(stored, null);
    session.write("license", `## Licencia\n\n${KEY}`);
    render(<Export project={stored} target={null} />);
    await box();
    expect(screen.getByText(WARNING)).toBeTruthy();
  });

  it("does not warn without one, and says what is masked and what is not", async () => {
    render(<Export project={project("# Mío\n")} target={null} />);
    await box();
    expect(screen.queryByText(WARNING)).toBeNull();
    expect(screen.getByText(/En lo que Glosa saca de tu código/)).toBeTruthy();
    expect(screen.getByText(/Lo que hayas escrito tú en el README/)).toBeTruthy();
  });

  it("is not ready until the saved draft has been read, and says it is damaged", async () => {
    let answer: (value: unknown) => void = () => {};
    world.read = () =>
      new Promise((resolve) => {
        answer = resolve;
      });
    let seen = false;
    const observer = new MutationObserver(() => {
      seen ||= document.querySelector("input[type=checkbox]") !== null;
    });
    observer.observe(document.body, { childList: true, subtree: true });
    render(<Export project={project(null)} target="a" />);
    await screen.findByText("Preparando el README…");
    await new Promise((done) => setTimeout(done, 50));
    observer.disconnect();
    expect(seen).toBe(false);
    const button = screen.getByRole("button", { name: "Descargar el .zip" });
    expect(button.getAttribute("aria-disabled")).toBe("true");
    // Que se vea que no actúa.
    expect(button.className).toContain("aria-disabled:border-dashed");

    answer({ version: 9 });
    await box();
    expect(screen.getByText(/El borrador guardado no se entiende: el zip lleva/)).toBeTruthy();
    expect(button.getAttribute("aria-disabled")).toBeNull();
    expect(button.className).not.toContain("aria-disabled:border-dashed");
  });

  it("does not let the box change while the zip is being made", async () => {
    world.exported = { status: "working", done: 1, total: 2 };
    render(<Export project={project(null)} target={null} />);
    expect((await box()).disabled).toBe(true);
  });
});
