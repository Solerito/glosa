// R5 de la 3.5, «sin resumen engañoso»: lo que dicen la exportación y el README cuando faltan
// archivos de código por leer porque no carga su gramática.
import { describe, expect, it } from "vitest";
import { createCodeParser } from "../src";
import { analyze } from "./analyze-helpers";
import { pages } from "./export-helpers";
import { nodeHost } from "./node-host";
import { sectionOf } from "./readme-helpers";

const withoutPython = () =>
  createCodeParser({
    ...nodeHost,
    loadGrammar: async (id) => {
      if (id === "python") throw new Error("sin conexión");
      return nodeHost.loadGrammar(id);
    },
  });

const read = async (files: Record<string, string>) => {
  const project = await analyze(files, { parser: withoutPython() });
  const exported = pages(project);
  return {
    index: exported.get("indice.md") as string,
    coverage: exported.get("cobertura.md") as string,
    endpoints: sectionOf(project.model, "endpoints"),
  };
};

const PYTHON = "def run():\n    return 1\n";
const ALL = "No se ha podido leer ningún archivo de código, así que no se sabe qué hay dentro.";
const ONE = "1 archivo de código no se ha podido leer: lo que tenga dentro no está aquí.";
const ROUTE = 'import express from "express";\nconst app = express();\napp.get("/a", () => 1);\n';

describe("sin ningún archivo de código leído", () => {
  it("ni el índice, ni la cobertura, ni el README dicen que no haya nada", async () => {
    const { index, coverage, endpoints } = await read({ "a.py": PYTHON, "b.py": PYTHON });
    expect(index).toContain(ALL);
    expect(index).not.toContain("Sin módulos.");
    expect(coverage).toContain(ALL);
    expect(coverage).not.toContain("No hay símbolos que contar");
    expect(endpoints.pending).toEqual([
      "No se ha podido leer ningún archivo de código, así que no se sabe qué endpoints hay.",
    ]);
  });
});

describe("con archivos fallidos y alguno leído", () => {
  it("lo leído sale, y se avisa de lo que falta", async () => {
    const { index, coverage, endpoints } = await read({
      "a.py": PYTHON,
      "b.ts": "export const b = 1;\n",
    });
    expect(index).toContain(ONE);
    expect(index).toContain("b.ts");
    expect(coverage).toContain("Documentados: 0 de 1");
    expect(coverage).toContain(ONE);
    expect(endpoints.pending).toEqual([
      "No se han encontrado endpoints en el código analizado. " +
        "1 archivo de código no se ha podido leer.",
    ]);
  });

  it("si lo leído no tiene símbolos, la cobertura no dice que no los haya", async () => {
    const { coverage } = await read({ "a.py": PYTHON, "b.py": PYTHON, "c.ts": "\n" });
    expect(coverage).toContain("No hay símbolos que contar en lo que se ha podido leer.");
    expect(coverage).toContain("2 archivos de código no se han podido leer");
  });

  it("los endpoints que salen avisan de que puede faltar alguno", async () => {
    const { endpoints } = await read({ "a.py": PYTHON, "b.ts": ROUTE });
    expect(endpoints.markdown).toContain("| GET | `/a` |");
    expect(endpoints.markdown).toContain(
      "Puede faltar alguno: 1 archivo de código no se ha podido leer.",
    );
  });
});

describe("sin ningún fallo", () => {
  it("todo se dice como antes", async () => {
    const { index, coverage, endpoints } = await read({ "c.ts": "\n" });
    expect(index).not.toContain("no se ha podido");
    expect(coverage).toContain("No hay símbolos que contar.");
    expect(endpoints.pending).toEqual(["No se han encontrado endpoints en el código analizado."]);
  });
});
