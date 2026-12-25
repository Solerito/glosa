// @vitest-environment happy-dom
/**
 * Editor de README (2.3): lo que queda sin guardar, los enlaces a títulos y las notas. En archivo
 * aparte: las sesiones con algo pendiente son de todo el módulo.
 */
import type { ReadmeSection, StoredProject } from "@glosa/engine";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadMarkdown, SafeMarkdown } from "../src/components/safe-markdown";
import { SectionNotes } from "../src/features/readme/notes";
import { createReadmeSession, loadSession, SETTLED_MS } from "../src/features/readme/session";
import { privacyTexts } from "../src/texts/es-privacy";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const build = () => [];
const renderReadme = () => "";

/** Si el navegador preguntaría antes de cerrar. */
function asks() {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

async function opened(stored?: unknown) {
  vi.useFakeTimers();
  const save = vi.fn(async () => true);
  const session = createReadmeSession(build, renderReadme, { read: async () => stored, save });
  session.attach("a");
  await vi.advanceTimersByTimeAsync(0);
  const write = async (text: string) => {
    session.write("usage", text);
    await vi.advanceTimersByTimeAsync(SETTLED_MS);
  };
  return { session, save, write };
}

describe("unsaved changes", () => {
  it("R19 asks before closing only while something could not be saved", async () => {
    const { session, save, write } = await opened();
    await write("uno");
    expect(asks()).toBe(false);
    save.mockRejectedValueOnce(new Error("sin sitio"));
    await write("dos");
    expect(asks()).toBe(true);
    await write("tres");
    expect(session.getState().save).toBe("saved");
    expect(asks()).toBe(false);
    await write("x".repeat(1_000_001));
    expect(asks()).toBe(true);
    await write("corto");
    expect(asks()).toBe(false);
  });

  it("R19 keeps saying it failed while retrying, until a write gets through", async () => {
    const { session, save, write } = await opened();
    save.mockRejectedValueOnce(new Error("sin sitio"));
    await write("uno");
    session.write("usage", "dos");
    expect(session.getState().save).toBe("failed");
    await vi.advanceTimersByTimeAsync(SETTLED_MS);
    expect(session.getState().save).toBe("saved");
  });

  it("R17 says the saved project is gone", async () => {
    const { session, save, write } = await opened();
    save.mockResolvedValue(false);
    await write("uno");
    expect(session.getState().save).toBe("gone");
    session.forget();
    expect(session.getState().save).toBe("idle");
    expect(asks()).toBe(false);
  });

  it("R18 stops saying the draft is damaged once a new one is stored", async () => {
    const { session, write } = await opened({ version: 9 });
    expect(session.getState().problem).toBe("damaged");
    await write("uno");
    expect(session.getState().problem).toBeNull();
  });

  it("R16 reopening a saved project goes on with what could not be saved", async () => {
    // Sin IndexedDB, ni se lee ni se guarda.
    const model = {
      name: "demo",
      files: [],
      modules: [],
      symbols: [],
      relations: [],
      endpoints: [],
      entities: [],
      diagnostics: [],
      facts: new Proxy({}, { get: () => ({ status: "missing", lookedIn: [] }) }),
    };
    const project = () => ({ model, sources: [] }) as unknown as StoredProject;
    const first = await loadSession(project(), "b");
    first.attach("b");
    first.toggleEditing("usage");
    first.add("usage");
    await vi.waitFor(() => expect(first.getState().save).toBe("failed"));
    expect(await loadSession(project(), "b")).toBe(first);
    expect(await loadSession(project(), "c")).not.toBe(first);
    first.forget();
    expect(await loadSession(project(), "b")).not.toBe(first);
  });
});

describe("SafeMarkdown anchors", () => {
  it("R11 leaves images out of the name of a heading", async () => {
    const paint = await loadMarkdown();
    const names = (source: string) =>
      [...paint(`p\n\n${source}`, 1).querySelectorAll<HTMLElement>("[data-anchor]")].map(
        (heading) => heading.dataset.anchor,
      );
    expect(names("## ![logo](a.png) Título")).toEqual(["-título"]);
    expect(names("## Título ![logo](a.png)")).toEqual(["título-"]);
    expect(names("## 🚀 Empezar")).toEqual(["-empezar"]);
  });

  it("R11 counts repeated headings across the whole document", async () => {
    await loadMarkdown();
    // Con un párrafo delante: DOMPurify sobre happy-dom desenvuelve el primer elemento.
    const sources = [
      "## Ejemplo",
      "[uno](#ejemplo) [dos](#ejemplo-1) [tres](#ejemplo-1-1)",
      "## Ejemplo",
      "## Ejemplo 1",
    ];
    render(
      <div data-markdown-scope="">
        {sources.map((source, at) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: la lista no cambia.
          <SafeMarkdown key={at} source={`p\n\n${source}`} />
        ))}
      </div>,
    );
    const [first, second, third] = screen.getAllByRole("heading");
    for (const [name, heading] of [
      ["uno", first],
      ["dos", second],
      ["tres", third],
    ] as const) {
      await userEvent.click(screen.getByRole("link", { name }));
      expect(document.activeElement).toBe(heading);
    }
  });
});

describe("notes", () => {
  it("R1 lets every source of a datum be seen", () => {
    const sources = [1, 2, 3, 4, 5].map((line) => ({
      path: "package.json",
      span: { startLine: line, endLine: line, startOffset: line, endOffset: line + 1 },
    }));
    const section = {
      data: [{ text: "npm", sources, conflict: false }],
      pending: [],
      omitted: 0,
    } as unknown as ReadmeSection;
    render(<SectionNotes section={section} edited={false} />);
    const more = screen.getByText("2 orígenes más");
    expect(more.tagName).toBe("SUMMARY");
    expect(more.closest("details")?.textContent).toContain("package.json, línea 5");
  });
});

describe("privacy", () => {
  it("says a link in a README goes wherever it points, and sends no referrer", async () => {
    await loadMarkdown();
    expect(privacyTexts.leaves.body.join(" ")).toContain("a cualquier sitio");
    render(<SafeMarkdown source="[fuera](https://cualquiera.test/x)" />);
    const link = screen.getByRole<HTMLAnchorElement>("link");
    expect([link.href, link.rel]).toEqual(["https://cualquiera.test/x", "noreferrer noopener"]);
  });
});
