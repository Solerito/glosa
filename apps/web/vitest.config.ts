import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    // Next lo resuelve al compilar; fuera de él hace falta decirle cuál es.
    alias: {
      "server-only": fileURLToPath(
        new URL("./node_modules/next/dist/compiled/server-only/empty.js", import.meta.url),
      ),
    },
  },
  test: {
    include: ["test/**/*.{test,spec}.{ts,tsx}"],
    // Con la caché, los archivos nuevos no se prueban y no avisa.
    fsModuleCache: false,
  },
});
