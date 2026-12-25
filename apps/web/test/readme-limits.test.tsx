// @vitest-environment happy-dom
/** Editor de README (2.3): límites, propiedad de la vista previa y lo que se entrega. */
import type { ProjectModel } from "@glosa/engine";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import * as fc from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadMarkdown } from "../src/components/safe-markdown";
import { ReadmeScreen } from "../src/features/readme/readme-screen";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const source = (path: string) => ({
  path,
  span: { startLine: 3, endLine: 3, startOffset: 0, endOffset: 1 },
});
const missing = { status: "missing", lookedIn: [] };

/** Un proyecto sin nada, salvo los hechos que se den. */
function project(known: Record<string, unknown> = {}) {
  const model = {
    name: "demo",
    files: [],
    modules: [],
    symbols: [],
    relations: [],
    endpoints: [],
    entities: [],
    diagnostics: [],
    facts: new Proxy(known, { get: (all, key: string) => all[key] ?? missing }),
  } as unknown as ProjectModel;
  return { model, sources: [] } as never;
}

const open = async (known?: Record<string, unknown>) => {
  render(<ReadmeScreen project={project(known)} target={null} savingProject={false} />);
  // La primera vez se descarga el motor: con toda la tanda tarda más de 1 s.
  await screen.findByRole("region", { name: "Uso" }, { timeout: 4000 });
};
const click = (name: string) => userEvent.click(screen.getByRole("button", { name }));
const order = () =>
  [...document.querySelectorAll("[data-section]")].map((s) => s.getAttribute("data-section"));
const focused = () => document.activeElement?.getAttribute("aria-label");

/** Lo que entregaría «Descargar README.md». */
async function downloaded(): Promise<string> {
  const blobs: Blob[] = [];
  vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
    blobs.push(blob as Blob);
    return "blob:x";
  });
  await click("Descargar README.md");
  const bytes = new Uint8Array(await (blobs[0] as Blob).arrayBuffer());
  return new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
}

async function rewrite(section: string, text: string) {
  await click(`Editar ${section}`);
  const field = screen.getByRole("textbox", { name: `Markdown de ${section}` });
  await userEvent.clear(field);
  if (text) {
    field.focus();
    await userEvent.paste(text);
  }
}

describe("pantalla", () => {
  it("R1 names the README that exists and marks the data that disagrees", async () => {
    await open({
      existingReadme: { status: "found", value: "docs/LEEME.md", sources: [] },
      license: {
        status: "conflict",
        options: [
          { value: "MIT", source: source("package.json") },
          { value: "Apache-2.0", source: source("LICENSE") },
        ],
      },
    });
    expect(screen.getByText(/README en docs\/LEEME\.md, pero no se ha leído/)).toBeTruthy();
    const notes = screen.getByRole("complementary", { name: /Licencia/ });
    expect(within(notes).getAllByText("No coincide entre archivos.").length).toBeGreaterThan(0);
    expect(notes.textContent).toContain("package.json");
    expect(notes.textContent).toContain("LICENSE");
  });

  it("R2 R3 starts complete, and another template restores its order and keeps the texts", async () => {
    await open();
    const radio = (name: RegExp) => screen.getByRole<HTMLInputElement>("radio", { name });
    expect(radio(/^Completa/).checked).toBe(true);
    for (const what of [/Lo justo/, /Todo lo que se ha encontrado/, /Para enseñarlo/]) {
      expect(screen.getByText(what)).toBeTruthy();
    }
    await rewrite("Uso", "TEXTO PROPIO");
    await click("Bajar Instalación");
    await click("Quitar Licencia");
    await userEvent.click(radio(/^Portfolio/));
    expect(order()).toEqual(["intro", "demo", "decisions", "install", "usage", "license"]);
    expect(await downloaded()).toContain("\n\nTEXTO PROPIO\n\n");
  });

  it("R20 R21 hands over the sections byte by byte and counts what is pending", async () => {
    await open();
    for (const name of ["Título y descripción", "Instalación"]) await click(`Quitar ${name}`);
    // Quedan uso y licencia: CRLF, BOM, Unicode y bordes en blanco.
    await rewrite("Uso", "\n\n## Uso ñ 🚀 ﻿\r\n\r\n    sangría\r\n\n\n");
    await rewrite("Licencia", "> **Pendiente:** uno\n\n> **Pendiente:** dos");
    expect(await downloaded()).toBe(
      "## Uso ñ 🚀 ﻿\n\n    sangría\n\n> **Pendiente:** uno\n\n> **Pendiente:** dos\n",
    );
    expect(screen.getByText("Quedan 2 pendientes en el texto.")).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Copiar" }).disabled).toBe(false);

    // Vaciar una sección no deja líneas de más.
    const field = screen.getByRole("textbox", { name: "Markdown de Uso" });
    await userEvent.clear(field);
    expect(await downloaded()).toBe("> **Pendiente:** uno\n\n> **Pendiente:** dos\n");
  });

  it("R5 leaves the focus somewhere useful after removing and adding, and says it", async () => {
    await open();
    await click("Quitar Instalación");
    expect(focused()).toBe("Quitar Uso");
    expect(document.querySelector("[role=status].sr-only")?.textContent).toContain("Instalación");
    await click("Quitar Licencia");
    expect(focused()).toBe("Quitar Uso");
    // En la lista de fuera, el foco pasa al siguiente «Añadir».
    const adds = () =>
      screen.getAllByRole("button", { name: /^Añadir / }).map((b) => b.getAttribute("aria-label"));
    const next = adds()[1];
    await click(adds()[0] as string);
    expect(focused()).toBe(next);
    expect(document.querySelector("[role=status].sr-only")?.textContent).toMatch(
      /añadida en la posición \d de 3/,
    );
    for (const name of adds()) await click(name as string);
    expect(focused()).toMatch(/^(Quitar|Añadir) /);

    await rewrite("Uso", "mío");
    await click("Volver a lo generado en Uso");
    await click("Seguir con mi texto");
    await vi.waitFor(() => expect(focused()).toBe("Volver a lo generado en Uso"));
    await click("Volver a lo generado en Uso");
    await click("Sí, volver a lo generado");
    expect(focused()).toBe("Editar Uso");
  });
});

/** Trozos con los que se intenta colar algo por la vista previa. */
const SCHEMES = [
  "javascript:alert(1)",
  "JaVaScRiPt:x",
  "java\tscript:x",
  "&#x6A;avascript:x",
  "&Tab;javascript:x",
  "data:text/html,x",
  "vbscript:x",
  "file:///c",
  "https:archivo",
  "http:/x",
  "ht\ttps://a.test",
  "//host/a",
  "\\\\host\\a",
  "/\\host",
  "LICENSE",
  "?q=1",
  "",
  "https://a.test/x",
  "HTTPS://A.TEST",
  "mailto:a@b.test",
  "#fin",
];
const target = fc.oneof(fc.constantFrom(...SCHEMES), fc.string({ maxLength: 12 }));
const label = fc.constantFrom("x", "<b>", "![i](http://e.test/i.png)", "`c`", '" onload="x', "");
const piece = fc.oneof(
  fc.tuple(label, target).map(([l, t]) => `[${l}](${t})`),
  fc.tuple(label, target).map(([l, t]) => `[${l}](<${t}> "${l}")`),
  fc.tuple(label, target).map(([l, t]) => `![${l}](${t})`),
  target.map((t) => `<${t}>`),
  target.map((t) => `[r]\n\n[r]: ${t}`),
  target.map((t) => `|a|b|\n|:-:|--:|\n|[t](${t})|![t](${t})|`),
  target.map((t) => `## [h](${t}) {#contenido .x onclick=1}`),
  target.map((t) => `<a href="${t}" style="x" id="y" onclick="z">w</a>`),
  target.map((t) => `\`\`\`"><img src=${t} onerror=x>\ncode\n\`\`\``),
  target.map((t) => `${t}. n\n\n3. m`),
  fc.constantFrom(
    "<script>x</script>",
    "<img src=x onerror=y>",
    "<style>*{}</style>",
    "\n\n",
    "> ",
  ),
  fc.string({ unit: "binary", maxLength: 20 }),
);
const markdown = fc
  .array(fc.tuple(piece, fc.constantFrom("", " ", "\n", "\n\n", "\r\n")), { maxLength: 6 })
  .map((parts) => parts.map(([a, b]) => a + b).join(""));

/**
 * Ya en la página, como la deja el componente. Delante va un párrafo: DOMPurify sobre happy-dom
 * desenvuelve el primer elemento. El primer bloque se comprueba en navegadores (E2E).
 */
async function painter() {
  const paint = await loadMarkdown();
  return (text: string, offset: number) => {
    const holder = document.createElement("div");
    holder.replaceChildren(paint(`p\n\n${text}`, offset));
    return holder;
  };
}

const ALLOWED =
  /^(h[1-6]|p|a|ul|ol|li|blockquote|pre|code|em|strong|s|table|thead|tbody|tr|th|td|hr|br|div|span)$/;

describe("SafeMarkdown", () => {
  it("R10 R11 R12: no Markdown leaves anything that runs, loads or goes somewhere relative", async () => {
    const paint = await painter();
    let links = 0;
    await fc.assert(
      fc.asyncProperty(markdown, fc.constantFrom(0, 1), async (text, offset) => {
        const fragment = paint(text, offset);
        links += fragment.querySelectorAll("a").length;
        for (const element of fragment.querySelectorAll("*")) {
          expect(element.tagName.toLowerCase()).toMatch(ALLOWED);
          for (const { name } of element.attributes) {
            expect(name).not.toMatch(/^(on|style$|id$|src|srcset)/);
          }
        }
        for (const link of fragment.querySelectorAll("a")) {
          expect(link.getAttribute("href")).toMatch(/^(https?:\/\/|mailto:|#)/i);
        }
      }),
      { numRuns: 1000 },
    );
    // Si no sale ningún enlace, no se ha comprobado nada.
    expect(links).toBeGreaterThan(50);
  });

  it("R11: a heading with a link keeps its own name as anchor", async () => {
    const paint = await painter();
    const names = (text: string) =>
      [...paint(text, 1).querySelectorAll<HTMLElement>("[data-anchor]")].map(
        (heading) => heading.dataset.anchor,
      );
    expect(names("## Licencia")).toEqual(["licencia"]);
    expect(names("## [Licencia](LICENSE)")).toEqual(["licencia"]);
    expect(names("## Ver [docs](https://a.test)")).toEqual(["ver-docs"]);
  });
});
