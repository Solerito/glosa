/** Fallos del repaso (3.9) que piden un navegador. Cada prueba lleva el número del suyo. */
import type { Page } from "@playwright/test";
import {
  analyzeToReference,
  goToSection,
  heading,
  openFolder,
  openHome,
  openSample,
} from "./app.ts";
import { expect, test } from "./fixtures.ts";

const files = { "alfa.ts": "export const alfa = 1;\n" };

/** Un worker que acaba el análisis con el tiempo agotado y sin ningún módulo. */
const outOfTime = (page: Page) =>
  page.addInitScript(() => {
    class FakeWorker {
      onmessage: ((event: { data: unknown }) => void) | null = null;
      constructor() {
        queueMicrotask(() => this.emit({ type: "ready" }));
      }
      emit(data: unknown) {
        this.onmessage?.({ data });
      }
      postMessage({ type, jobId }: { type: string; jobId: string }) {
        if (type === "inventory") {
          const file = {
            path: "one.ts",
            size: 1,
            role: "source",
            language: "typescript",
            isTest: false,
            decision: { kind: "include" },
          };
          const inventory = { name: "demo", files: [file], omittedFolders: [], diagnostics: [] };
          this.emit({ type: "result", jobId, payload: { kind: "inventory", inventory } });
        } else {
          const limit = {
            severity: "warning",
            code: "limit-reached",
            params: { limit: "total-time" },
            at: null,
          };
          const model = {
            name: "demo",
            files: [],
            modules: [],
            symbols: [],
            relations: [],
            endpoints: [],
            diagnostics: [limit],
            coverage: { documented: 0, total: 0 },
          };
          const project = { model, sources: [] };
          this.emit({ type: "result", jobId, payload: { kind: "project", project } });
        }
      }
      terminate() {}
    }
    window.Worker = FakeWorker as unknown as typeof Worker;
  });

test("1: the reference says the result is partial, without going through the summary", async ({
  page,
}) => {
  await outOfTime(page);
  await openHome(page);
  await openFolder(page, files);
  await analyzeToReference(page);
  await expect(page.getByText("Resultado parcial")).toBeVisible();
});

test("3: a file dropped on privacy or on a missing page does not leave it", async ({ page }) => {
  for (const [path, title] of [
    ["/privacidad", "Privacidad"],
    ["/no-existe", /./],
  ] as const) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
    // Se repite hasta que React haya puesto lo suyo.
    await expect
      .poll(() =>
        page.evaluate(() => {
          const transfer = new DataTransfer();
          transfer.items.add(new File(["x"], "a.zip"));
          return ["dragover", "drop"].map((type) => {
            const event = new DragEvent(type, {
              bubbles: true,
              cancelable: true,
              dataTransfer: transfer,
            });
            document.querySelector("h1")?.dispatchEvent(event);
            return event.defaultPrevented;
          });
        }),
      )
      .toEqual([true, true]);
  }
});

test("7: each section has its own page title", async ({ page }) => {
  await openHome(page);
  await openFolder(page, files);
  await analyzeToReference(page);
  for (const [name, title] of [
    ["Cobertura", "Cobertura"],
    ["Exportar", "Exportar"],
    ["Resumen", "Resumen"],
    ["Revisión", "Revisa qué se va a leer"],
    ["Cobertura", "Cobertura"],
  ] as const) {
    await goToSection(page, name);
    await expect(heading(page, title)).toBeVisible();
    await expect(page).toHaveTitle(`${name} · Glosa`);
  }
});

/** Lo que se está moviendo en la página: animaciones en marcha y transiciones con duración. */
const moving = (page: Page) =>
  page.evaluate(() => [
    ...document
      .getAnimations()
      .map((one) => (one as CSSAnimation).animationName)
      // La que enseña un aviso a los 10 s no mueve nada.
      .filter((name) => name !== "late"),
    ...[...document.querySelectorAll("body *")]
      .filter((node) =>
        getComputedStyle(node)
          .transitionDuration.split(",")
          .some((time) => Number.parseFloat(time) > 0),
      )
      .map((node) => node.tagName),
  ]);

test("17: with reduced motion, nothing in the diagrams is animated", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openHome(page);
  await openSample(page);
  await analyzeToReference(page);
  await goToSection(page, "Diagramas");
  await expect(heading(page, "Diagramas")).toBeVisible();
  await expect(page.locator(".dg-canvas")).toBeVisible();
  expect(await moving(page)).toEqual([]);
  // Ni al ampliar ni al destacar una caja.
  await page.getByRole("button", { name: "Ampliar" }).click();
  await page.locator(".dg-canvas [tabindex='0']").focus();
  await page.keyboard.press("ArrowRight");
  expect(await moving(page)).toEqual([]);
});

test("L2: a review that was never analyzed is not said to have been deleted", async ({ page }) => {
  await openHome(page);
  for (const name of ["uno", "dos", "tres"]) {
    await openFolder(page, files, name);
    await page.getByRole("link", { name: "Glosa", exact: true }).click();
    await expect(page.getByRole("button", { name: "Abrir el ejemplo" })).toBeEnabled();
  }
  // Las revisiones: tres, dos y, detrás, la de uno.
  for (let step = 0; step < 5; step++) await page.goBack();
  await expect(heading(page, "Este proyecto ya no está en memoria")).toBeVisible();
  await expect(page.getByText("Ábrelo desde el inicio.")).toBeVisible();
  await expect(page.getByText("Se ha borrado")).toHaveCount(0);
});
