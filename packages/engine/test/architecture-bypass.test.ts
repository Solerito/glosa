// R13: formas de importar que no deben colarse.
import { describe, expect, it } from "vitest";
import { findLayerViolations } from "./architecture";

describe("R13: no se puede rodear la tabla", () => {
  it.each([
    ["require con ?.", 'require?.("../parsing/a");'],
    ["puntos escritos como escape", 'import x from "./\\u002e\\u002e/parsing/a";'],
  ])("con %s", (_, source) => {
    expect(findLayerViolations("model/a.ts", source)).not.toEqual([]);
  });
});
