// El nombre del zip: R2 de la 1.12.
import * as fc from "fast-check";
import { beforeAll, describe, expect, it } from "vitest";
import { exportProject, type StoredProject } from "../src";
import { analyze } from "./analyze-helpers";
import { OPTIONS } from "./export-helpers";

let project: StoredProject;

beforeAll(async () => {
  project = await analyze({ "a.ts": "" });
});

function fileName(name: string): string {
  const result = exportProject({ ...project, model: { ...project.model, name } }, OPTIONS);
  if (!result.ok) throw new Error(result.reason);
  return result.fileName;
}

const FAMILY = "\u{1F468}\u200D\u{1F469}\u200D\u{1F467}";
const RAINBOW = "\u{1F3F3}\uFE0F\u200D\u{1F308}";
const TECHNOLOGIST = "\u{1F469}\u{1F3FD}\u200D\u{1F4BB}";
const ENGLAND = "\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}";

describe("nombre del zip", () => {
  it.each(["demo", "mi.proyecto", "Mi Proyecto (v2)", "año_ñ", "console", "CON", "a."])(
    "%j no cambia",
    (name) => {
      expect(fileName(name)).toBe(`${name}-docs.zip`);
    },
  );

  it.each([
    ["CON.algo", "_CON.algo-docs.zip"],
    ["nul.tar.gz", "_nul.tar.gz-docs.zip"],
    ["com1 .x", "_com1 .x-docs.zip"],
    ["Lpt¹.x", "_Lpt¹.x-docs.zip"],
    ["  espacios", "espacios-docs.zip"],
    [".oculto", "oculto-docs.zip"],
    ["../x", "_x-docs.zip"],
    [". .CON.x", "_CON.x-docs.zip"],
    ["a\\b:c", "a_b_c-docs.zip"],
    ["a\u202Egpj.exe", "a_gpj.exe-docs.zip"],
    ["a\u200Db", "a_b-docs.zip"],
    ["a\uD800b", "a_b-docs.zip"],
    ["", "proyecto-docs.zip"],
    ["...", "proyecto-docs.zip"],
    [" . ", "proyecto-docs.zip"],
  ])("%j queda %j", (name, expected) => {
    expect(fileName(name)).toBe(expected);
  });

  it.each([FAMILY, RAINBOW, TECHNOLOGIST, ENGLAND])("el emoji %s se conserva entero", (emoji) => {
    expect(fileName(`a ${emoji}`)).toBe(`a ${emoji}-docs.zip`);
  });

  it.each([FAMILY, RAINBOW, TECHNOLOGIST, ENGLAND, "\u{1F1EA}\u{1F1F8}", "e\u0301"])(
    "al recortar no parte %s",
    (grapheme) => {
      for (const head of ["", "a", "ab", "abc"]) {
        const stem = fileName(head + grapheme.repeat(100)).slice(0, -"-docs.zip".length);
        const kept = stem.slice(head.length);
        expect(kept.length).toBeGreaterThan(0);
        expect(kept).toBe(grapheme.repeat(kept.length / grapheme.length));
      }
    },
  );

  const atom = fc.oneof(
    fc.constantFrom(
      ...'<>:"/\\|?*. -_~$a9ñ語'.split(""),
      "CON",
      "aux",
      "com1",
      "COM¹",
      "conin$",
      FAMILY,
      ENGLAND,
      "\u200D",
      "\u202E",
      "\u{E0067}",
      "\u00A0",
      "\u0000",
      "\n",
      "\uD800",
      "\uDC00",
    ),
    fc.string({ unit: "binary", maxLength: 3 }),
  );

  it("propiedad: siempre es válido en Windows y cabe", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(atom, { maxLength: 80 }),
        fc.nat({ max: 8 }),
        async (atoms, repeat) => {
          const name = fileName(atoms.join("").repeat(repeat || 1));
          expect(name.endsWith("-docs.zip")).toBe(true);
          expect(name).not.toMatch(/[<>:"/\\|?*]|\p{Cc}|\p{Cs}|\u202E/u);
          expect(name).not.toMatch(/^[. ]/);
          expect(name).not.toMatch(
            /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$) *(?:\.|$)/i,
          );
          expect(new TextEncoder().encode(name).length).toBeLessThanOrEqual(255);
          expect(name.isWellFormed()).toBe(true);
        },
      ),
      { numRuns: 500 },
    );
  });
});
