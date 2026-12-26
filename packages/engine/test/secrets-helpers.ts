// Las tablas de la 3.6 marcan con «…» lo que se tiene que tapar: la entrada es el texto sin las
// marcas y lo esperado, el mismo texto con `***` en cada una.
import { expect } from "vitest";
import { redactSecrets } from "../src";

export const written = (marked: string) => marked.replace(/[«»]/g, "");
export const masked = (marked: string) => marked.replace(/«[^»]*»/g, "***");

/** Comprueba un caso marcado, con y sin las formas de C#, y que tapar dos veces es como una. */
export function expectMasked(marked: string, count: number, forms = [false, true]): void {
  for (const extended of forms) {
    const result = redactSecrets(written(marked), { extended });
    expect({ extended, ...result }).toEqual({ extended, text: masked(marked), count });
    expect(redactSecrets(result.text, { extended })).toEqual({ text: result.text, count: 0 });
  }
}

/** Nada cambia, ni con las formas de C# ni sin ellas. */
export function expectKept(text: string, forms = [false, true]): void {
  for (const extended of forms) {
    expect({ extended, ...redactSecrets(text, { extended }) }).toEqual({
      extended,
      text,
      count: 0,
    });
  }
}

/** Claves de formato conocido, por trozos: enteras, GitHub puede bloquear el push. */
export const KNOWN = {
  openai: ["sk-", "proj-", "Ab1Cd2Ef3Gh4Ij5Kl6Mn7Op8Qr9St0"],
  aws: ["AKIA", "IOSFODNN7EXAMPL2"],
  github: ["gh", "p_", "a1B2c3D4e5".repeat(4)],
} as const;

/** Textos al azar sin formato conocido, de 32 caracteres o más. */
export const RANDOM = {
  mixed: ["q7Rk2mZ9xL4vB8nT", "1cW6yH3jF5dG0sPa"].join(""),
  base64: ["wJalr9XUtnF3EMI7", "K7MDENG+bPxRfiCY", "z2Kq8Lm4"].join(""),
  hex32: ["9f8c2a71b3e64d05", "a1c7f2839e0b6d4c"].join(""),
  hex64: ["9f8c2a71b3e64d05a1c7f2839e0b6d4c", "47be19d03a8f5c62e1b7940fd2a6c835"].join(""),
};
