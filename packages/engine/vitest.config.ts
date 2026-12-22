import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.{test,spec}.{ts,tsx}"],
    // Con la caché, los archivos nuevos no se prueban y no avisa.
    fsModuleCache: false,
  },
});
