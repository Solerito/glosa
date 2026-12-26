// Lo que comparten las pruebas del repaso de la 3.9. Lo marcado con «…» se tiene que tapar, por las
// tres puertas: `redactSecrets`, `redactCode` y `hideSecrets`. Las claves son falsas y van partidas,
// para que nadie las tome por buenas.
import { expect } from "vitest";
import { createSectionRenderer, redactSecrets } from "../src";
import { hideSecrets, redactCode } from "../src/security/redact";
import { analyze } from "./analyze-helpers";
import { pages } from "./export-helpers";
import { masked, written } from "./secrets-helpers";

export const K = ["Xk9q", "Lm2v", "Rt8w"].join("");
export const URL = ["https:", "//a.test"].join("");

/** `text` con la clave marcada donde pone `K`. */
export const key = (text: string) => text.replace(/\bK\b/g, `«${K}»`);

/** Lo marcado, cambiado en `hideSecrets`, y lo demás igual. */
export function expectHidden(marked: string, extended = true): void {
  const plain = written(marked);
  const code = hideSecrets(plain, { extended });
  expect(code).toHaveLength(plain.length);
  // Los trozos impares son los marcados: esos cambian, y lo demás no.
  let at = 0;
  for (const [index, part] of marked.split(/«([^»]*)»/).entries()) {
    const now = code.slice(at, at + part.length);
    if (index % 2 === 0) expect(now).toBe(part);
    else expect(now).not.toBe(part);
    at += part.length;
  }
}

/** Lo marcado, tapado en las puertas que se digan, y tapar dos veces es como una. */
export function expectDoor(
  redact: typeof redactSecrets,
  marked: string,
  extended: boolean = true,
): void {
  const { text } = redact(written(marked), { extended });
  expect({ door: redact.name, text }).toEqual({ door: redact.name, text: masked(marked) });
  expect(redact(text, { extended })).toEqual({ text, count: 0 });
}

/** En las tres puertas. */
export function hidden(marked: string, extended = true): void {
  expectDoor(redactSecrets, marked, extended);
  expectDoor(redactCode, marked, extended);
  expectHidden(marked, extended);
}

/** Nada cambia por ninguna puerta. */
export function kept(text: string, extended = true): void {
  for (const redact of [redactSecrets, redactCode]) {
    expect({ door: redact.name, ...redact(text, { extended }) }).toEqual({
      door: redact.name,
      text,
      count: 0,
    });
  }
  expect(hideSecrets(text, { extended })).toBe(text);
}

/** El zip entero y las fichas de un proyecto, en un solo texto, y sus avisos. */
export async function outputs(files: Record<string, string>) {
  const project = await analyze(files);
  const { model } = project;
  const render = createSectionRenderer(model);
  const sheets = model.symbols.map((symbol) => render({ symbol: symbol.id }));
  return {
    model,
    everything: [...pages(project).values(), ...sheets, JSON.stringify(model)].join("\n"),
    warned: model.diagnostics.filter(({ code }) => code === "secret-redacted"),
  };
}
