// R14: el worker no permite `eval`, y zod lo usa si no se le dice que no. Sin importaciones
// estáticas de `src`: el sustituto tiene que estar puesto antes de cargar zod.
import { expect, it } from "vitest";

it("R14: leer un proyecto guardado no intenta generar código", async () => {
  const real = globalThis.Function;
  let attempts = 0;
  const refuse = () => {
    attempts += 1;
    throw new EvalError("sin eval");
  };
  globalThis.Function = new Proxy(real, { construct: refuse, apply: refuse });
  try {
    const { readStoredProject } = await import("../src");
    const { sampleProject } = await import("./sample-project");
    expect(readStoredProject(sampleProject()).ok).toBe(true);
  } finally {
    globalThis.Function = real;
  }
  expect(attempts).toBe(0);
});
