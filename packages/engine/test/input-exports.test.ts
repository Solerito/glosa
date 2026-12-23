// Lo que la web y el análisis usan de la entrada, desde `@glosa/engine`.
import { describe, expect, it } from "vitest";
import {
  type EngineErrorCode,
  type InputFailure,
  omittedFolderReason,
  openInput,
} from "../src/index";
import { folderInput, LANGUAGES } from "./input-helpers";

describe("entrada desde el índice del motor", () => {
  it("abre un proyecto y dice qué carpetas no recorrer", async () => {
    const result = await openInput(folderInput({ "a.ts": "x" }), LANGUAGES);
    expect(result.ok).toBe(true);
    expect(omittedFolderReason("node_modules")).toBe("dependency");
  });

  it("sus errores son códigos del motor", async () => {
    const result = await openInput(folderInput({}), LANGUAGES);
    const selected = result.ok ? result.project.select([]) : result;
    // Si `InputFailure` tuviera un código que no es del motor, esto no compilaría.
    const code: EngineErrorCode | null = selected.ok ? null : (selected as InputFailure).code;
    expect(code).toBe("no-supported-files");
  });
});
