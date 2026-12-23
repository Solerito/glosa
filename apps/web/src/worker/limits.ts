/** Límites de la sección 4.5 del plan, más los márgenes del vigilante externo. */
export interface Limits {
  maxFiles: number;
  maxFileBytes: number;
  fileTimeMs: number;
  totalTimeMs: number;
  /** Lo que se espera sobre `fileTimeMs` antes de terminar el worker. */
  watchdogMarginMs: number;
  /** Hasta que el worker anuncia que está listo. */
  bootTimeMs: number;
  /** Carga del runtime y de una gramática. No cuenta como tiempo de ningún archivo. */
  loadTimeMs: number;
  /** Lectura de un archivo. */
  readTimeMs: number;
  /** Workers nuevos que se prueban con un mismo archivo antes de saltarlo. */
  maxRetries: number;
}

export const DEFAULT_LIMITS: Limits = {
  maxFiles: 5000,
  maxFileBytes: 1024 * 1024,
  fileTimeMs: 2000,
  totalTimeMs: 120_000,
  watchdogMarginMs: 1000,
  bootTimeMs: 15_000,
  loadTimeMs: 30_000,
  readTimeMs: 10_000,
  maxRetries: 2,
};
