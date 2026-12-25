/** Los textos nombran los lenguajes admitidos (R7 de la 3.5) y dicen cuál ha fallado (R5). */
import { languageAdapters, type ProjectModel } from "@glosa/engine";
import { describe, expect, it } from "vitest";
import { summarizeModel, unreadCode } from "../src/project/summary";
import { es, languageNames } from "../src/texts/es";
import { diagramTexts } from "../src/texts/es-diagrams";
import { failReasonText, grammarNotice, reviewTexts, unreadNotice } from "../src/texts/es-project";

/** El nombre suelto: que «JavaScript» no cuente como «Java». */
const naming = (name: string) =>
  new RegExp(`(^|[\\s(])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[\\s,.:)])`);

describe("R7: the texts name every registered language", () => {
  const texts = {
    portada: es.home.lead,
    "aviso de la portada": es.errors["no-supported-files"],
    "aviso de la revisión": reviewTexts.nothing,
    "diagrama de dependencias vacío": diagramTexts.empty,
  };

  it.each(languageAdapters.map(({ id }) => id))("%s", (id) => {
    const name = (languageNames as Record<string, string>)[id];
    expect(name, `falta el nombre de ${id}`).toBeDefined();
    for (const [where, text] of Object.entries(texts)) {
      expect(text, where).toMatch(naming(name as string));
    }
  });

  it("reads them as a list", () => {
    expect(es.home.lead).toContain("TypeScript, JavaScript, Python o C#");
    expect(es.errors["no-supported-files"]).toContain("TypeScript, JavaScript, Python y C#.");
  });
});

const model = (files: [string, "analyzed" | "partial" | "failed", string?][]) =>
  ({
    files: files.map(([language, kind, reason], at) => ({
      path: `a${at}`,
      role: "source",
      language,
      status: { kind, reason: reason ?? "grammar-unavailable" },
    })),
    symbols: [],
    endpoints: [],
    relations: [],
    coverage: { documented: 0, total: 0 },
    diagnostics: files.flatMap(([, kind], at) =>
      kind === "failed"
        ? [{ code: "grammar-unavailable", params: { path: `a${at}` }, at: null }]
        : [],
    ),
  }) as unknown as ProjectModel;

describe("R5: a grammar that does not load", () => {
  it("names the language of the file", () => {
    expect(failReasonText("grammar-unavailable", "csharp")).toBe(
      "no se ha podido cargar el analizador de C#",
    );
    expect(failReasonText("crashed", "csharp")).toBe("rompía el analizador");
    expect(grammarNotice(["python", "csharp"])).toContain("el analizador de Python y C#.");
  });

  it("names the languages of the affected files in the summary", () => {
    const summary = summarizeModel(
      model([
        ["typescript", "analyzed"],
        ["python", "failed"],
        ["python", "failed"],
      ]),
    );
    expect(summary.groups[0]?.languages).toEqual(["python"]);
    expect(summary.unread).toBeNull();
  });

  it("does not call a readable tests-only project unread", () => {
    const only = model([["typescript", "analyzed"]]);
    for (const file of only.files) file.isTest = true;
    expect(unreadCode(only)).toBeNull();
  });

  it("says nothing is known when no code file could be read", () => {
    expect(unreadCode(model([["python", "failed"]]))).toEqual(["python"]);
    expect(unreadCode(model([["csharp", "failed", "crashed"]]))).toEqual([]);
    expect(unreadCode(model([]))).toBeNull();
    expect(unreadNotice([])).not.toContain("analizador de");
  });
});
