/** 1 MB en menos de 1 s (R26 de la 1.5 y R11 de la 3.6); en la CI, el triple. */
export const SECRETS_LIMIT = process.env.CI ? 3_000 : 1_000;

const ATTEMPTS = 3;

/** El de la prueba entera: caben las tres medidas de dos funciones en la CI. */
export const SECRETS_TIMEOUT = 30_000;

/**
 * Lo que tarda `run`, en milisegundos: la mejor de hasta tres medidas. Con otras pruebas en
 * paralelo, una sola cuenta también lo que ha esperado al procesador. Si la primera ya cumple, no
 * repite; si el código es lento de verdad, fallan las tres.
 */
export function fastest(run: () => void, limit: number): number {
  let best = Number.POSITIVE_INFINITY;
  for (let attempt = 0; attempt < ATTEMPTS && best >= limit; attempt += 1) {
    const start = performance.now();
    run();
    best = Math.min(best, performance.now() - start);
  }
  return best;
}
