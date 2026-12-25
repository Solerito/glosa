// @vitest-environment happy-dom
/** Lo que el comentario documenta de un símbolo sin firma que llamar también se ve. */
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
import { SymbolView } from "../src/components/reference/symbol";
import { indexReference, type ReferenceData } from "../src/project/reference";
import { sha256 } from "../src/worker/handler";

afterEach(cleanup);

const SOURCE = `/**
 * Una estantería.
 * @param size cuántos huecos tiene
 * @param label cómo se llama
 */
export class Shelf {
  constructor(size: number, label: string) {}
  /** @returns el hueco libre */
  free = 0;
}

/** Sin nada que contar. */
export class Plain {}
`;

let project: StoredProject;
let data: ReferenceData;

beforeAll(async () => {
  const opened = await openInput(
    {
      kind: "files",
      origin: { kind: "folder", folderName: "demo" },
      files: [{ path: "a.ts", data: new Blob([SOURCE]) }],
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
  project = result.project;
  const reference = buildReference(project.model);
  data = indexReference(project, reference, createSectionRenderer(project.model, reference));
});

function show(name: string) {
  const entry = [...data.symbols.values()].find(
    ({ symbol }) => symbol.declarations[0]?.qualifiedName === name,
  );
  if (!entry) throw new Error(name);
  render(<SymbolView project={project} data={data} entry={entry} />);
}

const heading = (name: string) => screen.queryByRole("heading", { level: 2, name });
const section = (name: string) => heading(name)?.closest("section")?.textContent;

describe("symbol without a signature to call", () => {
  it("shows the parameters its comment documents, once", () => {
    show("Shelf");
    expect(section("Parámetros")).toContain("size cuántos huecos tiene");
    expect(section("Parámetros")).toContain("label cómo se llama");
    expect(screen.getAllByText("cuántos huecos tiene")).toHaveLength(1);
    // No hay firma con la que cruzarlo: no se dice nada del tipo.
    expect(section("Parámetros")).not.toContain("Tipo no escrito");
    expect(heading("Devuelve")).toBeNull();
  });

  it("shows what a property says it returns", () => {
    show("Shelf.free");
    expect(section("Devuelve")).toContain("el hueco libre");
    expect(heading("Parámetros")).toBeNull();
  });

  it("adds no empty section when the comment documents neither", () => {
    show("Plain");
    expect(heading("Parámetros")).toBeNull();
    expect(heading("Devuelve")).toBeNull();
  });
});
