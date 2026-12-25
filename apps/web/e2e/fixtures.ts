import { test as base, expect, type Page, type Request } from "@playwright/test";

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

/** Lo que cada página está descargando y cuándo cambió por última vez. */
const traffic = new WeakMap<Page, { pending: Set<Request>; changed: number }>();

/** Sigue las descargas de una página. La de la prueba ya se sigue; las de otro contexto, no. */
export function track(page: Page) {
  const state = { pending: new Set<Request>(), changed: Date.now() };
  traffic.set(page, state);
  const over = (request: Request) => {
    state.pending.delete(request);
    state.changed = Date.now();
  };
  page.on("request", (request) => {
    // Lo que sale de la memoria no usa la red.
    if (!/^https?:/.test(request.url())) return;
    state.pending.add(request);
    state.changed = Date.now();
  });
  page.on("requestfinished", over);
  page.on("requestfailed", over);
}

/**
 * Espera a que no quede nada por descargar. `waitForLoadState("networkidle")` no sirve sin otra
 * navegación: si la red ya estuvo quieta una vez, responde al momento con descargas en marcha.
 */
export async function settled(page: Page) {
  const state = traffic.get(page);
  if (!state) throw new Error("Falta `track(page)` antes de abrir nada.");
  await expect
    .poll(() => (state.pending.size === 0 ? Date.now() - state.changed : 0), {
      message: "sin descargas pendientes",
      timeout: 30_000,
    })
    .toBeGreaterThan(500);
}

export const test = base.extend<{ watch: Watch; repoGuard: undefined; tracked: undefined }>({
  tracked: [
    async ({ page }, use) => {
      track(page);
      await use(undefined);
    },
    { auto: true },
  ],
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
