import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.{test,spec}.{ts,tsx}"],
    // Con la caché, los archivos nuevos no se prueban y no avisa.
    fsModuleCache: false,
    // Para que `vi.resetModules` arranque también un runtime nuevo.
    server: { deps: { inline: ["web-tree-sitter"] } },
  },
});
