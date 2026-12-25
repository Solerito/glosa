// R5 de la 3.5, «sin resumen engañoso»: qué se escribe cuando no se ha podido leer ningún archivo
// de código porque no carga su gramática.
import { describe, expect, it } from "vitest";
import { createCodeParser } from "../src";
import { analyze } from "./analyze-helpers";
import { pages } from "./export-helpers";
import { nodeHost } from "./node-host";

const withoutPython = () =>
  createCodeParser({
    ...nodeHost,
    loadGrammar: async (id) => {
      if (id === "python") throw new Error("sin conexión");
      return nodeHost.loadGrammar(id);
    },
  });

describe("R5: la exportación con la única gramática caída", () => {
  it("no dice que el proyecto no tiene módulos", async () => {
    const project = await analyze(
      { "app/main.py": "def run():\n    return 1\n" },
      { parser: withoutPython() },
    );
    expect(project.model.files[0]?.status).toEqual({
      kind: "failed",
      reason: "grammar-unavailable",
    });
    expect(pages(project).get("indice.md")).not.toContain("Sin módulos.");
  });
});
