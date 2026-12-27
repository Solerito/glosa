// @vitest-environment happy-dom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AnnotatedCode, type CodeNote } from "../src/components/annotated-code";
import { Button } from "../src/components/button";
import { ErrorView } from "../src/components/error-view";
import { Header } from "../src/components/header";
import { Notice } from "../src/components/notice";
import { Progress } from "../src/components/progress";
import { ReferenceHome } from "../src/components/reference/home";
import { TextLink } from "../src/components/text-link";
import type { ReferenceData } from "../src/project/reference";

afterEach(cleanup);

const lines = [1, 2, 3, 4].map((n) => ({
  segments: [{ text: `linea ${n}`, tone: "plain" as const }],
}));
const note = (id: string, startLine: number, endLine: number): CodeNote => ({
  id,
  startLine,
  endLine,
  body: <p>cuerpo {id}</p>,
});

function annotated(notes: CodeNote[]) {
  return render(<AnnotatedCode lines={lines} firstLine={10} notes={notes} label="Código" />);
}

const chosenLines = (container: HTMLElement) =>
  [...container.querySelectorAll("[data-line][data-active]")].map((line) =>
    line.getAttribute("data-line"),
  );

describe("AnnotatedCode", () => {
  it("puts each note after its last line, with its range written", () => {
    const { container } = annotated([note("b", 13, 13), note("a", 10, 11)]);

    const order = [...container.querySelectorAll("[data-line], [data-note]")].map(
      (node) => node.getAttribute("data-line") ?? node.getAttribute("data-note"),
    );

    expect(order).toEqual(["10", "11", "a", "12", "13", "b"]);
    expect(screen.getByRole("button", { name: "Líneas 10 a 11" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Línea 13" })).toBeTruthy();
  });

  it("marks the lines of the only chosen note", async () => {
    const user = userEvent.setup();
    const { container } = annotated([note("a", 10, 11), note("b", 11, 13)]);
    const first = screen.getByRole("button", { name: "Líneas 10 a 11" });
    const second = screen.getByRole("button", { name: "Líneas 11 a 13" });

    await user.click(first);
    expect(chosenLines(container)).toEqual(["10", "11"]);

    second.focus();
    await user.keyboard("{Enter}");
    expect(chosenLines(container)).toEqual(["11", "12", "13"]);
    expect(first.getAttribute("aria-pressed")).toBe("false");
    expect(second.getAttribute("aria-pressed")).toBe("true");

    await user.keyboard(" ");
    expect(chosenLines(container)).toEqual([]);
  });

  it("reads a note with a bad range, without a brace or a button", () => {
    const { container } = annotated([note("reversed", 12, 11), note("outside", 40, 41)]);

    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText("Líneas 12 a 11")).toBeTruthy();
    expect(screen.getByText("cuerpo outside")).toBeTruthy();
    expect(container.querySelector(".annotated-flow-brace")).toBeNull();
  });

  it("hides braces and line numbers from screen readers", () => {
    const { container } = annotated([note("a", 10, 11)]);

    const hidden = container.querySelectorAll(
      ".annotated-number, .annotated-flow-brace, .annotated-gutter",
    );

    expect(hidden.length).toBe(lines.length + 2);
    for (const node of hidden) expect(node.getAttribute("aria-hidden")).toBe("true");
  });

  it("keeps the code away from translators and the numbers aligned", () => {
    const { container } = annotated([note("a", 10, 10)]);

    for (const block of container.querySelectorAll("pre")) {
      expect(block.getAttribute("translate")).toBe("no");
    }
    expect(screen.getByRole("button").className).toContain("tabular-nums");
  });

  it("R13: describes the range button with its note when the id has a space", () => {
    annotated([note("src/mi archivo.js:1", 10, 11)]);

    const ids = screen.getByRole("button").getAttribute("aria-describedby")?.split(/\s+/) ?? [];
    const described = ids.map((id) => document.getElementById(id)?.textContent ?? "").join("");

    expect(described).toBe("cuerpo src/mi archivo.js:1");
  });

  it("does not paint again the lines that do not change when a note is chosen", async () => {
    const reads = [0, 0, 0, 0];
    const counted = lines.map((line, index) => ({
      get segments() {
        reads[index] = (reads[index] ?? 0) + 1;
        return line.segments;
      },
    }));
    render(
      <AnnotatedCode lines={counted} firstLine={10} notes={[note("a", 10, 11)]} label="Código" />,
    );
    const before = [...reads];

    await userEvent.setup().click(screen.getByRole("button"));

    expect(reads.map((count, index) => count > (before[index] ?? 0))).toEqual([
      true,
      true,
      false,
      false,
    ]);
  });

  it("leaves no margin when there are no notes", () => {
    const { container } = annotated([]);

    expect(container.querySelector("svg")).toBeNull();
    expect(container.querySelector(".annotated")?.getAttribute("data-layout")).toBe("flow");
  });

  it("can be scrolled with the keyboard and has a name", () => {
    annotated([]);

    expect(screen.getByRole("region", { name: "Código" }).tabIndex).toBe(0);
  });
});

describe("pieces", () => {
  it("keeps names and paths of the index away from translators", async () => {
    const { container } = render(
      <Header
        sections={[{ label: "Referencia", href: "#a", current: true }]}
        index={{ title: "js-basic", items: [{ label: "slug.js", href: "#b" }] }}
      />,
    );
    // Cerrado, el panel no tiene contenido.
    expect(container.querySelector("dialog")?.open).toBe(false);
    expect(screen.queryByText("slug.js")).toBeNull();

    await userEvent.setup().click(screen.getByRole("button", { name: "Índice" }));

    expect(screen.getByText("slug.js").closest("[translate='no']")).not.toBeNull();
    expect(screen.getByText("js-basic").getAttribute("translate")).toBe("no");
  });

  it("opens the panel and gives the focus back when it closes", async () => {
    const user = userEvent.setup();
    const { container } = render(<Header sections={[{ label: "Referencia", href: "#a" }]} />);
    const opener = screen.getByRole("button", { name: "Índice" });

    await user.click(opener);
    expect(container.querySelector("dialog")?.open).toBe(true);
    expect(opener.getAttribute("aria-expanded")).toBe("true");

    await user.click(screen.getByRole("button", { name: "Cerrar" }));

    await vi.waitFor(() => expect(opener.getAttribute("aria-expanded")).toBe("false"));
    expect(document.activeElement).toBe(opener);
  });

  it("R11: does not give the focus back to the button after following a link", async () => {
    const user = userEvent.setup();
    render(<Header sections={[{ label: "Referencia", href: "#a" }]} />);
    const opener = screen.getByRole("button", { name: "Índice" });
    await user.click(opener);

    await user.click(within(screen.getByRole("dialog")).getByRole("link", { name: "Referencia" }));

    await vi.waitFor(() => expect(opener.getAttribute("aria-expanded")).toBe("false"));
    expect(document.activeElement).not.toBe(opener);
  });

  it("skips to the content without touching the fragment", async () => {
    window.location.hash = "#estado";
    render(
      <>
        <Header sections={[{ label: "Referencia", href: "#a" }]} />
        <main id="contenido">texto</main>
      </>,
    );
    const link = screen.getByRole("link", { name: "Saltar al contenido" });
    expect(link.getAttribute("href")).toBe("#contenido");

    await userEvent.setup().click(link);

    expect(document.activeElement).toBe(screen.getByRole("main"));
    expect(window.location.hash).toBe("#estado");
  });

  it("shows a progress without a known total", () => {
    render(<Progress label="Descarga">Descargando.</Progress>);

    const bar = screen.getByRole("progressbar", { name: "Descarga" });

    expect(bar.hasAttribute("value")).toBe(false);
    expect(bar.hasAttribute("max")).toBe(false);
  });

  it("makes a link outside a text 44 px tall and leaves the others inline", () => {
    render(
      <>
        <TextLink href="#a" standalone>
          suelto
        </TextLink>
        <TextLink href="#b">dentro</TextLink>
      </>,
    );

    expect(screen.getByRole("link", { name: "suelto" }).className).toContain("min-h-11");
    expect(screen.getByRole("link", { name: "dentro" }).className).not.toContain("min-h-11");
  });

  it("says what kind of notice it is with a word and an icon", () => {
    const { container } = render(<Notice kind="error">Algo.</Notice>);

    expect(screen.getByText("Error.")).toBeTruthy();
    expect(container.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
  });

  it("underlines links and lines up changing figures", () => {
    render(
      <>
        <TextLink href="#x">enlace</TextLink>
        <Progress label="Progreso" value={1} max={0}>
          1 de 4
        </Progress>
      </>,
    );

    expect(screen.getByRole("link").className.split(" ")).toContain("underline");
    expect(screen.getByText("1 de 4").className).toContain("tabular-nums");
    expect(screen.getByRole("progressbar", { name: "Progreso" }).getAttribute("max")).toBe("1");
  });

  it("keeps buttons from submitting a form by accident", () => {
    render(<Button>Vale</Button>);

    expect(screen.getByRole("button").getAttribute("type")).toBe("button");
  });

  it("shows the general error in Spanish and lets the page retry", async () => {
    const retry = vi.fn();
    render(<ErrorView onRetry={retry} />);

    await userEvent.setup().click(screen.getByRole("button", { name: "Reintentar" }));

    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Algo ha fallado");
    expect(screen.getByRole("link", { name: "Volver al inicio" }).getAttribute("href")).toBe("/");
    expect(retry).toHaveBeenCalledOnce();
  });
});

describe("R6 ReferenceHome", () => {
  it("says that a project has no modules and no endpoints", () => {
    const data = {
      ordered: [],
      endpoints: [],
      model: { name: "demo", files: [], diagnostics: [] },
    };
    render(<ReferenceHome data={data as unknown as ReferenceData} />);

    expect(screen.getByText("No hay ningún módulo que enseñar.")).toBeTruthy();
    expect(screen.getByText("No se ha encontrado ningún endpoint.")).toBeTruthy();
  });
});
