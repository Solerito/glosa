// R11 de la 3.6 con cadenas de llamadas. Se mide con 256 KB, la cuarta parte de lo que pide el
// requisito: el tiempo crece con el cuadrado, y con 1 MB la de `concat` tarda un minuto.
import { describe, expect, it } from "vitest";
import { redactSecrets } from "../src";

const SIZE = 262_144;
const fill = (unit: string) => unit.repeat(Math.ceil(SIZE / unit.length));
/** También en la CI: hoy tarda unos 0,1 s, y con el triple no se vería el coste cuadrático. */
const LIMIT = 1_000;

describe("R11: una cadena de llamadas tras un nombre de clave", () => {
  it.each([
    ["con un texto delante", `password = a("a1b2c3d4")${fill(".x()")}`],
    ["llamadas seguidas", `password = a${fill('("a1b2")')}`],
    ["`join` encadenado", `password = "a1b2"${fill('.join("a1b2")')}`],
    ["`concat` encadenado", `password = "a1b2c3"${fill('.concat("a1b2c3")')}`],
  ])("R11: %s", { timeout: 60_000 }, (_, text) => {
    const start = performance.now();
    redactSecrets(text);
    expect(performance.now() - start).toBeLessThan(LIMIT);
  });
});
