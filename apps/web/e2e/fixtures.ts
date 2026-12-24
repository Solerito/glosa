import { test as base, expect, type Page } from "@playwright/test";

declare global {
  interface Window {
    cspViolations: string[];
  }
}

interface Watch {
  /** Violaciones vistas por el documento actual y por la consola. */
  violations: () => Promise<string[]>;
  requests: string[];
}

export const test = base.extend<{ watch: Watch; repoGuard: undefined }>({
  // Toda prueba simula `/api/repo`: si una petición se escapa, no llega al servidor y falla.
  repoGuard: [
    async ({ context }, use) => {
      const unexpected: string[] = [];
      // Las rutas de la página van antes que esta.
      await context.route("**/api/repo**", (route) => {
        unexpected.push(route.request().url());
        return route.abort();
      });
      await use(undefined);
      expect(unexpected, "peticiones a /api/repo sin simular").toEqual([]);
    },
    { auto: true },
  ],
  watch: async ({ page }, use) => {
    const consoleViolations: string[] = [];
    const requests: string[] = [];
    page.on("console", (message) => {
      if (/content.security.policy|refused to/i.test(message.text())) {
        consoleViolations.push(message.text());
      }
    });
    page.on("request", (request) => requests.push(request.url()));
    // Se registra antes de que cargue nada del documento.
    await page.addInitScript(() => {
      window.cspViolations = [];
      document.addEventListener("securitypolicyviolation", (event) => {
        window.cspViolations.push(`${event.violatedDirective} ${event.blockedURI}`);
      });
    });
    await use({
      requests,
      violations: async () => [
        ...consoleViolations,
        ...(await page.evaluate(() => window.cspViolations)),
      ],
    });
  },
});

/**
 * React deja propiedades `__react*` en los nodos que ha hidratado. Sin JavaScript,
 * o con los scripts bloqueados, no aparecen.
 */
export function isHydrated(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const main = document.querySelector("main");
    return main !== null && Object.keys(main).some((key) => key.startsWith("__react"));
  });
}

export { expect };
