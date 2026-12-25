/** Lo que no debe decir la web cuando no se ha podido leer el código (R5 de la 3.5). */
import type { ProjectModel } from "@glosa/engine";
import { describe, expect, it } from "vitest";
import { emptyOf } from "../src/features/diagrams/empty";
import { unreadCode } from "../src/project/summary";
import { diagramTexts } from "../src/texts/es-diagrams";

type Kind = "analyzed" | "failed" | "skipped";

const file = (path: string, kind: Kind, isTest = false, language = "python") => ({
  path,
  role: "source",
  language,
  isTest,
  status: {
    kind,
    reason: kind === "skipped" ? "too-large" : "grammar-unavailable",
  },
});

const model = (...files: ReturnType<typeof file>[]) =>
  ({
    files,
    modules: [],
    symbols: [],
    entities: [],
    endpoints: [],
    relations: [],
    diagnostics: [],
  }) as unknown as ProjectModel;

describe("R5: qué cuenta como haber leído el código", () => {
  it("un fallo y lo demás saltado: no se ha leído nada", () => {
    expect(unreadCode(model(file("a.py", "failed"), file("b.py", "skipped")))).toEqual(["python"]);
  });

  it("todo saltado sin ningún fallo: no es un fallo", () => {
    expect(unreadCode(model(file("a.py", "skipped")))).toBeNull();
  });

  it("si solo se han leído las pruebas, el código sigue sin leer", () => {
    const only = model(
      file("app.py", "failed"),
      file("app.test.ts", "analyzed", true, "typescript"),
    );
    expect(unreadCode(only)).toEqual(["python"]);
  });
});

describe("R5: diagramas sin nada leído", () => {
  it("el de clases no afirma que no hay clases", () => {
    const params = { kind: "classes", folder: null } as Parameters<typeof emptyOf>[1];
    const chosen = { tests: false, related: false } as Parameters<typeof emptyOf>[2];
    const { text } = emptyOf(model(file("app.py", "failed")), params, chosen);
    expect(text).not.toBe(diagramTexts.noClasses);
  });
});
