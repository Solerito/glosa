// @vitest-environment happy-dom
/** Editor de README (2.3): borrador, vista previa y pantalla. */
import { buildReadme, type ProjectModel, renderReadme } from "@glosa/engine";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { loadMarkdown, SafeMarkdown } from "../src/components/safe-markdown";
import {
  type Build,
  defaultDraft,
  insert,
  move,
  parseDraft,
  type ReadmeDraft,
} from "../src/features/readme/draft";
import { createReadmeSession, SETTLED_MS } from "../src/features/readme/session";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const missing = { status: "missing", lookedIn: [] };
const model = {
  name: "demo",
  files: [],
  modules: [],
  symbols: [],
  relations: [],
  endpoints: [],
  entities: [],
  diagnostics: [],
  facts: new Proxy({}, { get: () => missing }),
} as unknown as ProjectModel;
const build: Build = (template) => buildReadme(model, template).sections;
const known = build("complete").map(({ id }) => id);

function session(stored: unknown = undefined) {
  const save = vi.fn(async (_id: string, _draft: ReadmeDraft) => true);
  const read = vi.fn(async () => stored);
  return { save, read, session: createReadmeSession(build, renderReadme, { read, save }) };
}

describe("draft", () => {
  it("R4 moves, stops at the edges and puts back in the template place", () => {
    const ids = defaultDraft(build, "complete").sections;
    expect(ids).toEqual(["intro", "install", "usage", "license"]);
    expect(move(ids, "intro", -1)).toEqual(ids);
    expect(move(ids, "license", 1)).toEqual(ids);
    expect(move(ids, "usage", -1)).toEqual(["intro", "usage", "install", "license"]);
    expect(insert(["intro", "license"], "stack", known)).toEqual(["intro", "stack", "license"]);
  });

  it("R18 rejects what it does not understand", () => {
    const good = defaultDraft(build, "essential");
    expect(parseDraft(good, known)).toEqual(good);
    for (const bad of [
      null,
      "x",
      { ...good, version: 2 },
      { ...good, template: "other" },
      { ...good, sections: ["intro", "intro"] },
      { ...good, sections: ["nope"] },
      { ...good, texts: { intro: 1 } },
      { ...good, texts: [] },
    ]) {
      expect(parseDraft(bad, known)).toBeNull();
    }
  });
});

describe("session", () => {
  it("R15 writes each change at once, one at a time, and ends with the last", async () => {
    vi.useFakeTimers();
    const { session: open, save } = session();
    open.attach("a");
    await vi.advanceTimersByTimeAsync(0);
    open.write("usage", "uno");
    expect(save).toHaveBeenCalledTimes(1);
    open.write("usage", "dos");
    open.write("usage", "tres");
    expect(save).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(SETTLED_MS);
    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls[1]?.[1].texts).toEqual({ usage: "tres" });
    expect(open.getState().save).toBe("saved");
  });

  it("R15 does not wait for the write in flight when the page is hidden", async () => {
    const { session: open, save } = session();
    open.attach("a");
    await Promise.resolve();
    open.write("usage", "x");
    open.write("usage", "xy");
    window.dispatchEvent(new Event("pagehide"));
    expect(save).toHaveBeenCalledTimes(2);
  });

  it("R19 says that it could not save, and tries again with the next change", async () => {
    vi.useFakeTimers();
    const { session: open, save } = session();
    save.mockRejectedValueOnce(new Error("sin sitio"));
    open.attach("a");
    await vi.advanceTimersByTimeAsync(0);
    open.write("usage", "x");
    await vi.advanceTimersByTimeAsync(SETTLED_MS);
    expect(open.getState().save).toBe("failed");
    open.write("usage", "y");
    await vi.advanceTimersByTimeAsync(SETTLED_MS);
    expect(open.getState().save).toBe("saved");
  });

  it("R18 keeps a damaged draft until there is a change", async () => {
    vi.useFakeTimers();
    const { session: open, save } = session({ version: 9 });
    open.attach("a");
    await vi.advanceTimersByTimeAsync(5 * SETTLED_MS);
    expect(open.getState().problem).toBe("damaged");
    expect(save).not.toHaveBeenCalled();
  });

  it("R19 does not save more than a million characters, and says so", async () => {
    vi.useFakeTimers();
    const { session: open, save } = session();
    open.attach("a");
    await vi.advanceTimersByTimeAsync(0);
    open.write("usage", "x".repeat(1_000_001));
    await vi.advanceTimersByTimeAsync(SETTLED_MS);
    expect(open.getState().save).toBe("too-large");
    expect(save).not.toHaveBeenCalled();
  });

  it("R16 saves what was changed before the project was saved", async () => {
    vi.useFakeTimers();
    const { session: open, save, read } = session();
    open.write("usage", "antes");
    open.attach("a");
    await vi.advanceTimersByTimeAsync(SETTLED_MS);
    expect(read).not.toHaveBeenCalled();
    expect(save).toHaveBeenCalledTimes(1);
  });
});

/** Cargas hostiles: ni se ejecutan ni dejan un destino o una petición. */
const HOSTILE = [
  '<img src=x onerror="alert(1)">',
  "<script>alert(1)</script>",
  "[x](javascript:alert(1))",
  "[x](JaVaScRiPt:alert(1))",
  "[x](&#106;avascript:alert(1))",
  "[x](data:text/html;base64,PHNjcmlwdD4=)",
  "[x](//evil.test/a)",
  "[x](\\\\evil.test/a)",
  "[x](https:src/a.ts)",
  "[x](vbscript:x)",
  "![x](https://evil.test/a.png)",
  '<a href="javascript:alert(1)">x</a>',
  "|a|\n|:-:|\n|b|",
  '```"><img src=x>\ncode\n```',
  '[x](https://a.test "\\" onmouseover=\\"alert(1)")',
];

describe("SafeMarkdown", () => {
  beforeAll(async () => {
    await loadMarkdown();
  });

  it("R10 R11 R12 leaves nothing that runs, loads or goes to a relative address", () => {
    for (const source of HOSTILE) {
      // Con un párrafo delante: DOMPurify sobre happy-dom desenvuelve el primer elemento.
      const { container, unmount } = render(<SafeMarkdown source={`p\n\n${source}`} />);
      expect(container.querySelector(".markdown *"), source).not.toBeNull();
      expect(container.querySelector("img, script, iframe, [style]"), source).toBeNull();
      for (const element of container.querySelectorAll("*")) {
        for (const { name } of element.attributes) expect(name, source).not.toMatch(/^on/);
      }
      for (const link of container.querySelectorAll("a[href]")) {
        expect(link.getAttribute("href"), source).toMatch(/^(https?:\/\/|mailto:|#)/);
      }
      unmount();
    }
  });

  it("R11 opens outside links apart and does not follow relative ones", () => {
    const source = "[out](https://a.test/x) [file](LICENSE) [mail](mailto:a@b.test)";
    const { container } = render(<SafeMarkdown source={source} />);
    const links = [...container.querySelectorAll("a")];
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "https://a.test/x",
      "mailto:a@b.test",
    ]);
    expect(links[0]?.rel).toBe("noreferrer noopener");
    expect(links[0]?.target).toBe("_blank");
    expect(container.querySelector(".md-nolink")?.textContent).toContain("file");
  });

  it("R11 R14 moves to a heading without changing the address, and keeps the order", async () => {
    const before = window.location.hash;
    const source = "[ir](#instalaci%C3%B3n)\n\n## Instalación\n\n##### Hondo\n\n# contenido";
    const { container } = render(<SafeMarkdown source={source} headingOffset={1} />);
    expect([...container.querySelectorAll("h1,h2,h3,h4,h5,h6")].map((h) => h.tagName)).toEqual([
      "H3",
      "H4",
      "H2",
    ]);
    expect(container.querySelector("[id]")).toBeNull();
    await userEvent.click(screen.getByRole("link", { name: "ir" }));
    expect(document.activeElement?.textContent).toBe("Instalación");
    expect(window.location.hash).toBe(before);
  });

  it("keeps table alignment and list start without style", () => {
    const { container } = render(<SafeMarkdown source={"|a|\n|--:|\n|b|\n\n3. c"} />);
    expect(container.querySelector("td")?.getAttribute("align")).toBe("right");
    expect(container.querySelector("ol")?.getAttribute("start")).toBe("3");
  });
});

describe("ReadmeScreen", () => {
  it("R1 to R9: edits, removes, adds and announces with the keyboard", async () => {
    const { ReadmeScreen } = await import("../src/features/readme/readme-screen");
    const user = userEvent.setup();
    const project = { model, sources: [] } as never;
    render(<ReadmeScreen project={project} target={null} savingProject={false} />);
    const section = (name: string) => screen.getByRole("region", { name });
    await screen.findByRole("region", { name: "Uso" });

    await user.click(screen.getByRole("button", { name: "Bajar Instalación" }));
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Bajar Instalación");
    expect(screen.getByText("Instalación: posición 3 de 4.")).toBeTruthy();
    await user.keyboard("{Enter}");
    // Ya es la última: el botón no actúa y el foco pasa al contrario.
    await act(async () => {});
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Subir Instalación");

    await user.click(screen.getByRole("button", { name: "Editar Uso" }));
    const field = screen.getByRole("textbox", { name: "Markdown de Uso" });
    await user.clear(field);
    await user.type(field, "mío");
    expect(within(section("Uso")).getByText(/Editada a mano/)).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Volver a lo generado en Uso" }));
    await user.click(screen.getByRole("button", { name: "Sí, volver a lo generado" }));
    expect(within(section("Uso")).queryByText(/Editada a mano/)).toBeNull();

    for (const name of ["Título y descripción", "Licencia", "Instalación", "Uso"]) {
      await user.click(screen.getByRole("button", { name: `Quitar ${name}` }));
    }
    expect(screen.getByText(/Has quitado todas las secciones/)).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Copiar" }).disabled).toBe(true);
    await user.click(screen.getByRole("button", { name: "Añadir Uso" }));
    expect(section("Uso")).toBeTruthy();
  });
});
