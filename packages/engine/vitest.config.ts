import { configDefaults, defineConfig } from "vitest/config";

/**
 * Miden cerca de su límite: con otras pruebas en paralelo cuentan también lo que esperan, y tras
 * ellas, con el procesador caliente, tardan hasta un tercio más.
 */
const TIMED = [
  "test/csharp-limits.test.ts",
  "test/facts-hostile.test.ts",
  "test/secrets-time.test.ts",
  "test/secrets-break-time.test.ts",
  "test/secrets-visible-time.test.ts",
  "test/secrets-time-310.test.ts",
];

export default defineConfig({
  test: {
    // Con la caché, los archivos nuevos no se prueban y no avisa.
    fsModuleCache: false,
    // Para que `vi.resetModules` arranque también un runtime nuevo.
    server: { deps: { inline: ["web-tree-sitter"] } },
    projects: [
      {
        extends: true,
        test: {
          name: "motor",
          include: ["test/**/*.{test,spec}.{ts,tsx}"],
          exclude: [...configDefaults.exclude, ...TIMED],
          sequence: { groupOrder: 1 },
        },
      },
      {
        // Antes que las demás, y de una en una.
        extends: true,
        test: {
          name: "tiempos",
          include: TIMED,
          fileParallelism: false,
          sequence: { groupOrder: 0 },
        },
      },
    ],
  },
});
