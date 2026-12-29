// @vitest-environment happy-dom
/** Tarea 3.9, lote de la web: lo que la ficha y las pantallas enseñan de lo que ya sabe el motor. */
import {
  analyzeProject,
  buildReference,
  createCodeParser,
  createSectionRenderer,
  languageAdapters,
  openInput,
  type StoredProject,
} from "@glosa/engine";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { nodeHost } from "../../../packages/engine/test/node-host";
import { Comment } from "../src/components/comment";
import { SymbolView } from "../src/components/reference/symbol";
import { Coverage } from "../src/components/screens/coverage";
import { Diagnostics } from "../src/components/screens/diagnostics";
import { parseComment, parseInline } from "../src/project/comment";
import { commentsOf } from "../src/project/docs";
import { lineNotes } from "../src/project/notes";
import { firstOf, indexReference, type ReferenceData } from "../src/project/reference";
import { groupDiagnostics, summarizeModel, unreadFiles } from "../src/project/summary";
import { searchDocuments } from "../src/search";
import { sha256 } from "../src/worker/handler";

afterEach(cleanup);

async function load(files: Record<string, string>) {
  const opened = await openInput(
    {
      kind: "files",
      origin: { kind: "folder", folderName: "demo" },
      files: Object.entries(files).map(([path, text]) => ({ path, data: new Blob([text]) })),
      omittedFolders: [],
    },
    languageAdapters,
  );
  if (!opened.ok) throw new Error(opened.code);
  const result = await analyzeProject({
    input: opened.project,
    overrides: [],
    avoid: { files: [], grammars: [] },
    parser: createCodeParser(nodeHost),
    hash: sha256,
    now: () => 0,
    signal: { aborted: false },
    onProgress: () => {},
  });
  if (result.status !== "done") throw new Error(result.status);
  const project = result.project;
  const reference = buildReference(project.model);
  const data = indexReference(project, reference, createSectionRenderer(project.model, reference));
  return { project, data };
}

describe("fallo 45: numeración de las listas", () => {
  it("fallo 45: las líneas en blanco no parten la lista", () => {
    expect(parseComment("1. a\n\n2. b\n\n3. c")).toEqual([
      { kind: "list", ordered: true, items: [["a"], ["b"], ["c"]].map(textOf) },
    ]);
  });

  it("fallo 45: empieza por el número escrito, también tras una lista anidada", () => {
    expect(parseComment("3. c\n4. d")).toMatchObject([{ kind: "list", start: 3 }]);
    expect(parseComment("1. a\n   - x\n2. b")).toMatchObject([
      { ordered: true },
      { ordered: false },
      { ordered: true, start: 2 },
    ]);
  });

  // Cada elemento como texto, con sus saltos.
  const lists = (text: string) =>
    parseComment(text).map((block) =>
      block.kind === "list"
        ? block.items.map((item) =>
            item.map((part) => (part.kind === "link" ? part.label : part.text)).join(""),
          )
        : block.kind,
    );

  it.each([
    ["una línea en blanco deja la lista en espera", "- a\n\n- b", [["a", "b"]]],
    ["una valla la cierra", "1. a\n```\nx\n```\n2. b", [["a"], "code", ["b"]]],
    ["otra clase de marca abre otra", "- a\n1. b\n- c", [["a"], ["b"], ["c"]]],
    ["pegada y sin sangrar, sigue", "1. Abre\ny entra.\n2. Cierra", [["Abre y entra.", "Cierra"]]],
    ["pegada y sangrada, sigue", "- a\n  b\n- c", [["a b", "c"]]],
    ["sangrada tras un blanco, aparte", "1. a\n\n   b\n   c\n2. d", [["a\n\nb c", "d"]]],
    ["sin sangrar tras un blanco, fuera", "1. a\n\nb", [["a"], "paragraph"]],
    ["número sangrado, dentro", "1. a\n   1. x\n   sigue\n2. b", [["a\n1. x sigue", "b"]]],
    ["número sangrado tras un blanco", "1. a\n\n   7. x\n2. b", [["a\n\n7. x", "b"]]],
    ["dos columnas desde la primera marca", "  1. a\n    2. x\n  3. b", [["a\n2. x", "b"]]],
    ["una columna no basta", "1. a\n 2. b", [["a", "b"]]],
    ["con tabulador y muy sangrado", "1. a\n\t1. x\n          2. y", [["a\n1. x\n2. y"]]],
    ["elemento vacío sin salto de sobra", "-  \n\n  a", [["a"]]],
  ])("fallo 45: %s", (_, text, expected) => {
    expect(lists(text)).toEqual(expected);
    expect(lists(text.replaceAll("\n", "\r\n"))).toEqual(expected);
  });

  it("fallo 45: un acento suelto no se empareja con otra línea propia del elemento", () => {
    expect(lists("1. un ` suelto\n   1. y ` otro")).toEqual([["un ` suelto\n1. y ` otro"]]);
  });

  it("fallo 45: el elemento pinta sus saltos", () => {
    const { container } = render(<Comment text={"1. a\n\n   b"} />);
    const item = container.querySelector("li");
    expect(item?.className).toBe("whitespace-pre-line");
    expect(item?.textContent).toBe("a\n\nb");
  });

  it("fallo 45: un año al principio de una línea no abre una lista", () => {
    expect(parseComment("Se quitó en la versión\n2024. Usa la otra")).toEqual([
      { kind: "paragraph", parts: textOf(["Se quitó en la versión 2024. Usa la otra"]) },
    ]);
  });
});

function textOf([text]: string[]) {
  return [{ kind: "text", text }];
}

it("fallo 162: un código partido en dos líneas no convierte en código la prosa de detrás", () => {
  expect(parseInline("Usa `a\nb` y luego `c`.")).toEqual([
    { kind: "text", text: "Usa " },
    { kind: "code", text: "a b" },
    { kind: "text", text: " y luego " },
    { kind: "code", text: "c" },
    { kind: "text", text: "." },
  ]);
  // Una línea en blanco sí corta: un acento suelto no se empareja con otro párrafo.
  expect(parseInline("Un ` suelto\n\ny `c`")).toContainEqual({ kind: "code", text: "c" });
});

describe("fallo 165: tres acentos que se cierran en su línea", () => {
  it("fallo 165: no es una valla y no se pierde", () => {
    expect(parseComment("```npm start``` arranca.\nY sigue.")).toEqual([
      {
        kind: "paragraph",
        parts: [
          { kind: "code", text: "npm start" },
          { kind: "text", text: " arranca. Y sigue." },
        ],
      },
    ]);
  });

  it("fallo 165: una valla de cuatro lleva otra dentro, y también vale ~~~", () => {
    expect(parseComment("````md\n```\na\n```\n````")).toEqual([
      { kind: "code", text: "```\na\n```" },
    ]);
    expect(parseComment("~~~ts\nb\n~~~\nfin")).toMatchObject([
      { kind: "code", text: "b" },
      { kind: "paragraph" },
    ]);
  });
});

const CS = `namespace Demo;

public class Result
{
    public void Fail() {}
}

public class Result<T>
{
    public void Ok() { Result.Twice<int>(); new Shop().A("x"); }
    public static void Twice<U>() {}
}

public class Shop
{
    private void A() {}
    public void A(string street) {}
}
`;

const TS = `export class Failing {}

/** @throws RangeError: si es negativo */
export function colon(x: number) {
  if (x < 0) throw new RangeError("x");
}

/** @throws {@link RangeError} si es negativo */
export function linked(x: number) {
  if (x < 0) throw new RangeError("x");
}

/** @throws RangeError si es negativo */
export function rethrown(x: number) {
  try {
    if (x < 0) throw new RangeError("x");
  } catch (error) {
    throw error;
  }
}

/**
 * Corre.
 * @example Con título
 * \`\`\`ts
 * run();
 * \`\`\`
 * y otra
 * ~~~
 * run(2);
 * ~~~
 */
export function run(times?: number) {}
`;

let project: StoredProject;
let data: ReferenceData;

beforeAll(async () => {
  ({ project, data } = await load({ "a.cs": CS, "b.ts": TS }));
});

function entryOf(name: string, title?: string) {
  const found = [...data.symbols.values()].find(
    ({ symbol }) => symbol.declarations[0]?.qualifiedName === name && symbol.title === title,
  );
  if (!found) throw new Error(name);
  return found;
}

const show = (name: string, title?: string) =>
  render(<SymbolView project={project} data={data} entry={entryOf(name, title)} />);

const section = (name: string) =>
  screen.queryByRole("heading", { level: 2, name })?.closest("section")?.textContent;

describe("fallo 127: Result y Result<T> son dos", () => {
  const title = (id: string) => data.symbols.get(id)?.symbol.title;

  it("fallo 127: la ficha y sus miembros llevan el título", () => {
    show("Result", "Result<T>");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Result<T>");
    expect(section("Miembros")).toContain("Ok");
    expect(section("Miembros")).not.toContain("Fail");
  });

  it("fallo 127: el buscador da los dos y el resumen los cuenta", () => {
    const hits = searchDocuments(project.model, undefined, title);
    expect(hits.filter(({ kind }) => kind === "class").map(({ name }) => name)).toEqual(
      expect.arrayContaining(["Result", "Result<T>"]),
    );
    const plain = searchDocuments(project.model).filter(({ name }) => name === "Result");
    expect(plain.filter(({ kind }) => kind === "class")).toHaveLength(2);
    expect(summarizeModel(project.model).symbols).toBe(
      searchDocuments(project.model).filter(({ kind }) => kind !== "module").length,
    );
  });

  it("fallo 127: las notas y la cobertura usan el título", async () => {
    const ok = entryOf("Result.Ok", "Result<T>.Ok").symbol.declarations;
    const twice = entryOf("Result.Twice", "Result<T>.Twice").symbol.declarations;
    expect(lineNotes(data, ok).notes.flatMap(({ calls }) => calls).length).toBeGreaterThan(0);
    expect(twice).toHaveLength(1);
    render(<Coverage project={project} />);
    expect(await screen.findByText("Result<T>")).toBeDefined();
  });
});

describe("fallo 130: la sobrecarga privada no se enseña", () => {
  it("fallo 130: ni en la ficha ni en el buscador", () => {
    show("Shop.A");
    expect(document.body.textContent).not.toContain("private");
    expect(document.body.textContent).not.toContain("privado");
    expect(section("Firma")).toContain("string street");
    expect(firstOf(entryOf("Shop.A").symbol).signature).toContain("street");
    const hit = searchDocuments(project.model).find(({ name }) => name === "Shop.A");
    expect(hit?.exported).toBe(true);
  });
});

it("fallo 133: un @param, @returns, @throws o @example sin texto no dice nada", () => {
  const declaration = entryOf("run").symbol.declarations[0];
  if (!declaration?.doc) throw new Error("sin comentario");
  const doc = {
    ...declaration.doc,
    summary: "",
    description: "",
    params: [{ name: "x", text: "" }],
    returns: "",
    throws: [{ type: "", text: "" }],
    examples: [""],
    tags: [{ name: "remarks", text: "" }],
  };
  expect(commentsOf([{ ...declaration, doc }])).toEqual([]);
  const said = { ...doc, params: [{ name: "x", text: "el número" }] };
  expect(commentsOf([{ ...declaration, doc: said }])).toHaveLength(1);
});

describe("fallos 137 y 138: errores, como en el zip", () => {
  const errors = (name: string) => {
    show(name);
    return [...document.querySelectorAll("li")]
      .map((item) => item.textContent?.trim() ?? "")
      .filter((text) => /RangeError|sin tipo/.test(text) && !text.startsWith("Lanza"));
  };

  it("fallo 138: no repite el de un @throws sin llaves o con @link", () => {
    expect(errors("colon")).toEqual(["RangeError: si es negativo"]);
    cleanup();
    expect(errors("linked")).toEqual(["RangeError si es negativo"]);
  });

  it("fallo 137: un @throws de otro tipo no calla el error sin tipo", () => {
    expect(errors("rethrown")).toEqual(["RangeError si es negativo", "Un error sin tipo escrito"]);
  });
});

it("fallo 164: el título de un ejemplo es prosa y cada valla, código", () => {
  show("run");
  const code = [...document.querySelectorAll("section pre.code-sample")].map(
    (pre) => pre.textContent,
  );
  expect(code).toEqual(["run();", "run(2);"]);
  expect(section("Ejemplos")).toContain("Con título");
  expect(section("Ejemplos")).not.toMatch(/```|~~~/);
});

it("fallo 78: una ruta repetida no se cuenta como sin leer", () => {
  const read = { severity: "warning", code: "read-error" } as const;
  const groups = groupDiagnostics([
    { ...read, params: { path: "a.ts", copies: 2 }, at: { path: "a.ts", span: null } },
    { ...read, params: { path: "b.ts", binary: 1 }, at: { path: "b.ts", span: null } },
    { ...read, params: { path: "c.ts" }, at: { path: "c.ts", span: null } },
  ]);
  render(<Diagnostics groups={groups} />);
  const said = [...document.querySelectorAll("ul > li")].map((item) => item.textContent ?? "");
  expect(said).toHaveLength(3);
  expect(said[0]).toContain("Hay rutas repetidas: de cada una se ha leído la última copia.");
  expect(said[0]).not.toContain("No se han podido leer");
  // Fallo 70: el binario tiene su texto.
  expect(said[1]).toContain("Por dentro son binarios y no se han leído.");
  expect(said[2]).toContain("No se han podido leer.");
});

it("fallo 72: cuenta los archivos sin leer igual que el motor", () => {
  const file = project.model.files[0];
  if (!file) throw new Error("sin archivos");
  const skipped = (reason: "binary" | "limit" | "too-large" | "gitignore") => ({
    ...file,
    role: "source" as const,
    status: { kind: "skipped" as const, reason },
  });
  const files = [skipped("binary"), skipped("limit"), skipped("too-large"), skipped("gitignore")];
  expect(unreadFiles({ ...project.model, files })).toBe(3);
});

it("fallo 8: la ficha dice «Se llama desde», como el zip", () => {
  show("Result.Twice", "Result<T>.Twice");
  expect(screen.queryByRole("heading", { level: 2, name: "Se llama desde" })).not.toBeNull();
});

it("fallo 128: los espacios de dentro de una firma no se juntan", async () => {
  const py =
    'def pad(indent="    "):\n    """Sangra."""\n\n\nclass Box:\n    def pad(self, a="  "):\n        pass\n';
  const loaded = await load({ "p.py": py });
  for (const name of ["pad", "Box"]) {
    const entry = [...loaded.data.symbols.values()].find(
      ({ symbol }) => symbol.declarations[0]?.qualifiedName === name,
    );
    if (!entry) throw new Error(name);
    render(<SymbolView project={loaded.project} data={loaded.data} entry={entry} />);
    // Sin el bloque de código, que ya es un `pre`.
    const shown = [...document.querySelectorAll("p, h3, code")].filter(
      (node) => !node.closest("pre") && /="( {4}| {2})"|^" {4}"$/.test(node.textContent ?? ""),
    );
    expect(shown.length).toBeGreaterThan(0);
    for (const node of shown) expect(node.className).toContain("whitespace-pre-wrap");
    cleanup();
  }
});
