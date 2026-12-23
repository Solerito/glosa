import { tmpdir } from "node:os";
import path from "node:path";
import { defineConfig, devices } from "@playwright/test";

// El banco no entra en `pnpm e2e` ni en la CI. Se lanza con `pnpm bench:worker`, que compila antes.
const port = 3200;
const baseURL = `http://localhost:${port}`;

export default defineConfig({
  testDir: ".",
  testMatch: "*.bench.ts",
  outputDir: path.join(tmpdir(), "glosa-bench-playwright"),
  // Una medida cada vez: dos a la vez se quitarían procesador.
  workers: 1,
  fullyParallel: false,
  timeout: 900_000,
  reporter: "list",
  // Sin trazas ni capturas: llevarían nombres de archivo de los proyectos medidos.
  use: { baseURL, trace: "off", screenshot: "off", video: "off" },
  projects: [
    // `channel: "chromium"` es el Chromium completo con el modo sin cabeza nuevo.
    { name: "chromium", use: { ...devices["Desktop Chrome"], channel: "chromium" } },
    { name: "webkit", use: { ...devices["Desktop Safari"] } },
  ],
  webServer: {
    command: `pnpm start --port ${port}`,
    cwd: "..",
    url: baseURL,
    reuseExistingServer: false,
    env: { NEXT_TELEMETRY_DISABLED: "1" },
  },
});
