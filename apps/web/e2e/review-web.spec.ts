/** Fallos del repaso (3.9) de navegación, estado y foco. Cada prueba lleva el número del suyo. */
import { copyFileSync, mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";
import {
  analyzeToReference,
  count,
  goToSection,
  heading,
  openBare,
  openFolder,
  openHome,
  openSample,
  showSummary,
} from "./app.ts";
import { expect, test } from "./fixtures.ts";

const SAVED = "Guardado en este navegador.";
const REVIEW = "Revisa qué se va a leer";
const HOME_TITLE = /./;
const NOBODY = "00000000-0000-4000-8000-000000000000";

/** Un proyecto de una carpeta, analizado y guardado. Devuelve su identificador. */
async function analyzed(page: Page, name: string, files: Record<string, string>) {
  await openFolder(page, files, name);
  await analyzeToReference(page);
  await expect(page.getByText(SAVED)).toBeVisible();
  return projectId(page);
}

const projectId = (page: Page) =>
  new URLSearchParams(new URL(page.url()).hash.slice(1)).get("proyecto") as string;

const toHome = async (page: Page) => {
  await page.getByRole("link", { name: "Glosa", exact: true }).click();
  await expect(page.getByRole("button", { name: "Abrir el ejemplo" })).toBeEnabled();
};

/** Cambia el fragmento como quien lo escribe a mano: sin recargar. */
const typeHash = (page: Page, hash: string) =>
  page.evaluate((next) => {
    location.hash = next;
  }, hash);

/** Sigue un enlace sin que Playwright desplace la página para pulsarlo. */
const follow = (page: Page, href: string) =>
  page.evaluate((target) => {
    const link = [...document.querySelectorAll<HTMLAnchorElement>("a")].find((a) =>
      a.getAttribute("href")?.startsWith(target),
    );
    if (!link) throw new Error(`no hay enlace ${target}`);
    link.click();
  }, href);

const one = { "alfa.ts": "export const alfa = 1;\n" };
const two = { "beta.ts": "export const beta = 2;\n" };

/** Retrasa lo que el worker devuelve al abrir un guardado, mientras `window.glosaDelay` diga. */
const slowRestore = (page: Page) =>
  page.addInitScript(() => {
    const Real = window.Worker;
    window.Worker = class extends Real {
      override set onmessage(listener: ((event: MessageEvent) => void) | null) {
        super.onmessage =
          listener &&
          ((event: MessageEvent) => {
            const data = event.data as { type?: string; payload?: { kind?: string } };
            const delay = (window as { glosaDelay?: number }).glosaDelay ?? 0;
            if (data?.payload?.kind === "project" && delay) {
              setTimeout(() => listener.call(this, event), delay);
            } else listener.call(this, event);
          });
      }
    };
  });

test("64: back to a module of the previous project shows that project", async ({ page }) => {
  await openHome(page);
  const first = await analyzed(page, "uno", one);
  await follow(page, "#vista=referencia&modulo=alfa.ts");
  await expect(heading(page, "alfa.ts")).toBeVisible();
  await toHome(page);
  const second = await analyzed(page, "dos", two);
  expect(second).not.toBe(first);

  // La referencia de dos, su revisión, la portada y el módulo de uno.
  for (let step = 0; step < 3; step++) await page.goBack();
  await expect(heading(page, "alfa.ts")).toBeVisible();
  expect(projectId(page)).toBe(first);
  await page.reload();
  await expect(heading(page, "alfa.ts")).toBeVisible();

  await typeHash(page, `vista=resumen&proyecto=${second}`);
  await expect(heading(page, "Resumen")).toBeVisible();
  await expect(page.getByText("dos", { exact: true }).first()).toBeVisible();
});

test("64: an identifier that does not exist says so, before and after reloading", async ({
  page,
}) => {
  await openHome(page);
  await analyzed(page, "uno", one);
  await typeHash(page, `vista=referencia&proyecto=${NOBODY}`);
  await expect(heading(page, "Este proyecto ya no está guardado")).toBeVisible();
  await page.reload();
  await expect(heading(page, "Este proyecto ya no está guardado")).toBeVisible();
});

test("64: with another one in review, the address of a saved one shows the saved one", async ({
  page,
}) => {
  await openHome(page);
  const first = await analyzed(page, "uno", one);
  await toHome(page);
  await openFolder(page, two, "dos");
  await typeHash(page, `vista=referencia&modulo=alfa.ts&proyecto=${first}`);
  await expect(heading(page, "alfa.ts")).toBeVisible();
});

test("64: navigating while a saved one is opening ends in the one the address asks", async ({
  page,
}) => {
  await slowRestore(page);
  await openHome(page);
  const first = await analyzed(page, "uno", one);
  await toHome(page);
  const second = await analyzed(page, "dos", two);
  await toHome(page);
  await page.evaluate(() => {
    (window as { glosaDelay?: number }).glosaDelay = 1500;
  });
  await page.getByRole("button", { name: "Abrir uno", exact: true }).click();
  await expect(page.getByText("Abriendo el proyecto guardado")).toBeVisible();
  await typeHash(page, `vista=referencia&modulo=beta.ts&proyecto=${second}`);
  await expect(heading(page, "beta.ts")).toBeVisible();
  await page.goBack();
  await expect(heading(page, "Referencia")).toBeVisible();
  expect(projectId(page)).toBe(first);
});

test("71: after reloading, back returns to the position", async ({ page }) => {
  const long = Array.from({ length: 200 }, (_, at) => `export const v${at} = ${at};`).join("\n");
  await openHome(page);
  await analyzed(page, "largo", { "largo.ts": `${long}\n`, "otro.ts": "export const b = 1;\n" });
  await follow(page, "#vista=referencia&modulo=largo.ts");
  await expect(heading(page, "largo.ts")).toBeVisible();
  await expect(page.locator("[data-line]").first()).toBeVisible();
  const position = () => page.evaluate(() => Math.round(window.scrollY));
  await page.evaluate(() => window.scrollTo(0, 500));
  await expect.poll(position).toBe(500);
  await follow(page, "#vista=referencia&modulo=otro.ts");
  await expect(heading(page, "otro.ts")).toBeVisible();
  await page.reload();
  await expect(heading(page, "otro.ts")).toBeVisible();
  await page.goBack();
  await expect(heading(page, "largo.ts")).toBeVisible();
  // Con 1 px de margen: el navegador redondea la posición que se le devuelve.
  await expect.poll(async () => Math.abs((await position()) - 500)).toBeLessThanOrEqual(1);
});

const SECTIONS = [
  ["Referencia", "Referencia"],
  ["README", "README"],
  ["Diagramas", "Diagramas"],
  ["Cobertura", "Cobertura"],
  ["Exportar", "Exportar"],
  ["Resumen", "Resumen"],
  ["Revisión", REVIEW],
] as const;

/** A 360 px las secciones están siempre en el panel. */
async function fromPanel(page: Page, name: string) {
  await page.getByRole("button", { name: "Índice" }).click();
  await page.getByRole("dialog").getByRole("link", { name, exact: true }).click();
}

const focused = (page: Page) =>
  page.evaluate(() => {
    const at = document.activeElement;
    return at === null || at === document.body ? "body" : `${at.tagName} ${at.textContent}`;
  });

test("89: at 360 px every change of section from the panel focuses the title", async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 360, height: 780 });
  const lost: string[] = [];
  for (const [from, fromTitle] of SECTIONS) {
    // Página nueva en cada tanda: WebKit corta a quien cambia el historial más de 100 veces en
    // 10 s, y la prueba llega. Con un recargar no vale: un guardado no tiene la revisión.
    await openHome(page);
    await openSample(page);
    await analyzeToReference(page);
    for (const [to, toTitle] of SECTIONS) {
      if (from === to) continue;
      await fromPanel(page, from);
      await expect(heading(page, fromTitle)).toBeVisible();
      await fromPanel(page, to);
      await expect(heading(page, toTitle)).toBeVisible();
      const ok = await expect(heading(page, toTitle))
        .toBeFocused({ timeout: 2000 })
        .then(
          () => true,
          () => false,
        );
      if (!ok) lost.push(`${from} a ${to}: ${await focused(page)}`);
    }
  }
  expect(lost).toEqual([]);
});

test("90: choosing the section one is already in focuses the title", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await openHome(page);
  await openSample(page);
  await analyzeToReference(page);
  for (const [name, title] of SECTIONS) {
    await fromPanel(page, name);
    await expect(heading(page, title)).toBeVisible();
    await fromPanel(page, name);
    await expect.soft(heading(page, title), `otra vez ${name}`).toBeFocused();
  }
  await fromPanel(page, "Diagramas");
  await page
    .getByRole("navigation", { name: "Tipo de diagrama" })
    .getByRole("link", { name: "Llamadas", exact: true })
    .click();
  await fromPanel(page, "Diagramas");
  await expect.soft(heading(page, "Diagramas"), "desde llamadas").toBeFocused();
  await page.goBack();
  await expect.soft(heading(page, "Diagramas"), "con Atrás").toBeFocused();
});

test("91: coming back home focuses its title, and the first load does not", async ({ page }) => {
  await openHome(page);
  const title = page.getByRole("heading", { level: 1, name: HOME_TITLE });
  await expect(title).not.toBeFocused();
  await openSample(page);
  await analyzeToReference(page);
  await toHome(page);
  await expect(title).toBeFocused();
  await page.goBack();
  await expect(heading(page, "Referencia")).toBeVisible();
  await page.goForward();
  await expect(title).toBeFocused();
  await page.reload();
  await expect(page.getByRole("button", { name: "Abrir el ejemplo" })).toBeEnabled();
  await expect(title).not.toBeFocused();
});

const textSize = (page: Page, size: string) =>
  page.evaluate((value) => {
    document.documentElement.style.fontSize = value;
  }, size);

test("95: in the diagram tables, the folder does not cover the type of the box", async ({
  page,
}) => {
  const long = "carpetaconunnombrelarguisimosinningunespacio";
  const other = "otracarpetaconunnombrelargoquetampocosepuede";
  await openHome(page);
  await openFolder(page, {
    [`${long}/moduloconunnombrebastantelargodeverdad.ts`]: `import "../${other}/b";\nexport const a = 1;\n`,
    [`${other}/b.ts`]: "export const b = 1;\n",
  });
  await analyzeToReference(page);
  await goToSection(page, "Diagramas");
  await page
    .getByRole("navigation", { name: "Tipo de diagrama" })
    .getByRole("link", { name: "Dependencias", exact: true })
    .click();
  await page.getByRole("button", { name: "Ver como tabla" }).click();
  await expect(page.locator(".diagram-table .diagram-place").first()).toBeVisible();
  const covered = () =>
    page.evaluate(() => {
      const found: string[] = [];
      for (const place of document.querySelectorAll(".diagram-place")) {
        const top = place.getBoundingClientRect();
        for (const before of place.parentElement?.children ?? []) {
          if (before === place || !before.matches("span.text-faded")) continue;
          for (const box of before.getClientRects()) {
            const over = Math.min(box.bottom, top.bottom) - Math.max(box.top, top.top);
            if (over > 1) found.push(`${before.textContent}: ${Math.round(over)}px`);
          }
        }
      }
      return found;
    });
  for (const [width, size] of [
    [320, "100%"],
    [360, "100%"],
    [768, "100%"],
    [320, "200%"],
    [360, "200%"],
    [768, "200%"],
    [1280, "200%"],
  ] as const) {
    await page.setViewportSize({ width, height: 800 });
    await textSize(page, size);
    await expect.soft.poll(covered, `${width} px a ${size}`).toEqual([]);
  }
});

test("114: the review with the text at 200 % does not scroll sideways", async ({ page }) => {
  await openHome(page);
  await openSample(page);
  const overflow = () =>
    page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  await textSize(page, "200%");
  for (const width of [360, 320]) {
    await page.setViewportSize({ width, height: 780 });
    await expect.soft.poll(overflow, `el ejemplo a ${width} px`).toBeLessThanOrEqual(0);
  }
  await page
    .getByRole("checkbox", { name: /^Leer / })
    .last()
    .uncheck();
  for (const width of [360, 320]) {
    await page.setViewportSize({ width, height: 780 });
    await expect.soft.poll(overflow, `tras excluir a ${width} px`).toBeLessThanOrEqual(0);
  }
});

test("121: deleting the project in another tab changes what this one says", async ({
  page,
  context,
}) => {
  await openHome(page);
  await openBare(page);
  await analyzeToReference(page);
  await expect(page.getByText(SAVED)).toBeVisible();
  await goToSection(page, "README");
  await expect(heading(page, "README")).toBeVisible();
  await page
    .getByRole("button", { name: /^Quitar / })
    .first()
    .click();
  await expect(page.getByText("Borrador guardado.")).toBeVisible();

  const other = await context.newPage();
  await openHome(other);
  await other.getByRole("button", { name: "Borrar todos" }).click();
  await other.getByRole("button", { name: /^Sí/ }).click();
  await expect(other.getByText("Todavía no hay ninguno.")).toBeVisible();

  await expect(page.getByText(SAVED)).toHaveCount(0);
  await expect(page.getByText(/se ha borrado en otra pestaña/)).toBeVisible();
  await expect(page.getByText("Borrador guardado.")).toHaveCount(0);
  await expect(page.getByText(/el proyecto guardado ya no está/i)).toBeVisible();
  // El proyecto sigue aquí.
  await expect(heading(page, "README")).toBeVisible();
});

const YOURS = [
  "# Taller de Ana",
  "",
  "Lo escrito a mano.",
  "",
  "## Instalación",
  "",
  "Pide las claves antes.",
  "",
].join("\n");

const MERGING = {
  "README.md": YOURS,
  "index.ts": "export const a = 1;\n",
  "package.json": JSON.stringify({
    name: "taller",
    license: "MIT",
    scripts: { dev: "node index.ts", test: "vitest" },
  }),
  "package-lock.json": "{}",
};

/** Pulsa con el teclado y comprueba que el foco sigue en algún sitio a la vista. */
async function press(page: Page, article: string, name: string) {
  const entry = page.getByRole("article", { name: article, exact: true });
  await entry.getByRole("button", { name, exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect.soft.poll(() => focused(page), `${article}: ${name}`).not.toBe("body");
}

test("152: merging the README with the keyboard never loses the focus", async ({ page }) => {
  await openHome(page);
  await openFolder(page, MERGING);
  await analyzeToReference(page);
  await goToSection(page, "README");
  const install = "Instalación";
  await expect(page.getByRole("article", { name: install, exact: true })).toBeVisible();

  // Las dos, Editar, La mía y Ver.
  await press(page, install, "Las dos");
  await press(page, install, `Editar ${install}`);
  await press(page, install, "La mía");
  await press(page, install, `Ver ${install}`);

  // Volver a lo generado, con la tuya elegida.
  await press(page, install, "Las dos");
  await press(page, install, `Editar ${install}`);
  await page.getByRole("textbox", { name: `Markdown de ${install}` }).fill("Texto cambiado");
  await press(page, install, "La mía");
  await press(page, install, `Volver a lo generado en ${install}`);
  await press(page, install, "Sí, volver a lo generado");

  // Una añadida, que se quita mientras se edita.
  const added = "Uso";
  await expect(page.getByRole("article", { name: added, exact: true })).toBeVisible();
  await press(page, added, `Editar ${added}`);
  await press(page, added, "No añadir");
  await press(page, added, `Ver ${added}`);
});

test("153: moving a section down keeps the focused button on screen", async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 500 });
  await openHome(page);
  await openSample(page);
  await analyzeToReference(page);
  await goToSection(page, "README");
  await page.getByRole("radio", { name: /^Hacer uno nuevo/ }).check();
  await expect(page.locator("[data-section]").first()).toBeVisible();
  const ids = await page
    .locator("[data-section]")
    .evaluateAll((all) => all.map((one) => one.getAttribute("data-section") as string));
  const out = () =>
    page.evaluate(() => {
      const at = document.activeElement;
      if (!at || at === document.body) return "body";
      const box = at.getBoundingClientRect();
      return box.top >= -1 && box.bottom <= innerHeight + 1
        ? "dentro"
        : `fuera: ${Math.round(box.top)} de ${innerHeight}`;
    });
  for (const id of ids.slice(0, -1)) {
    for (let step = 0; step < ids.length; step++) {
      const button = page.locator(`[data-focus="down:${id}"]`);
      if ((await button.getAttribute("aria-disabled")) === "true") break;
      await button.focus();
      await page.keyboard.press("Enter");
      await expect.soft.poll(out, `bajar ${id}, paso ${step + 1}`).toBe("dentro");
    }
  }
});

test("159: reloading with slow code never says there is no project open", async ({ page }) => {
  await openHome(page);
  await openSample(page);
  await analyzeToReference(page);
  await expect(page.getByText(SAVED)).toBeVisible();
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const scripts = /_next\/static\/.*\.js/;
  await page.route(scripts, async (route) => {
    await held;
    await route.continue();
  });
  const none = heading(page, "No hay ningún proyecto abierto");
  await page.reload({ waitUntil: "commit" });
  await expect(page.locator("#contenido")).toBeVisible();
  await expect.soft(none).toHaveCount(0);
  release();
  await expect(heading(page, "Referencia")).toBeVisible();
  await expect(none).toHaveCount(0);

  await page.unroute(scripts);
  await page.goto("/proyecto");
  await expect(none).toBeVisible();
});

/** Retrasa el final de las transacciones mientras `window.glosaDelay` diga. */
const slowDatabase = (page: Page) =>
  page.addInitScript(() => {
    const add = IDBTransaction.prototype.addEventListener;
    IDBTransaction.prototype.addEventListener = function (
      this: IDBTransaction,
      type: string,
      listener: EventListenerOrEventListenerObject,
      options?: boolean | AddEventListenerOptions,
    ) {
      const delay = (window as { glosaDelay?: number }).glosaDelay ?? 0;
      const late =
        delay && type === "complete" && typeof listener === "function"
          ? (event: Event) => setTimeout(() => listener.call(this, event), delay)
          : listener;
      return add.call(this, type, late, options);
    } as typeof add;
  });

test("160: what was written while the project was saving is not lost", async ({ page }) => {
  await slowDatabase(page);
  await openHome(page);
  await openFolder(page, one, "uno");
  await page.evaluate(() => {
    (window as { glosaDelay?: number }).glosaDelay = 4000;
  });
  await analyzeToReference(page);
  await goToSection(page, "README");
  await page
    .getByRole("button", { name: /^Editar / })
    .first()
    .click();
  await page.getByRole("textbox").first().fill("Lo escrito mientras se guardaba");
  await expect(page.getByText(SAVED)).toHaveCount(0);
  await toHome(page);
  // El guardado termina con la portada delante.
  await expect(page.getByRole("button", { name: "Abrir uno", exact: true })).toBeVisible();
  await page.evaluate(() => {
    (window as { glosaDelay?: number }).glosaDelay = 0;
  });
  const drafts = () =>
    page.evaluate(
      () =>
        new Promise<number>((resolve) => {
          const opening = indexedDB.open("glosa");
          opening.onsuccess = () => {
            const count = opening.result.transaction("drafts").objectStore("drafts").count();
            count.onsuccess = () => {
              opening.result.close();
              resolve(count.result);
            };
          };
        }),
    );
  await expect.poll(drafts, { timeout: 10_000 }).toBe(1);
  await openSample(page);
  await toHome(page);
  await page.getByRole("button", { name: "Abrir uno", exact: true }).click();
  await expect(heading(page, "Referencia")).toBeVisible();
  await goToSection(page, "README");
  await expect(page.getByText("Lo escrito mientras se guardaba")).toBeVisible();
});

/**
 * Retiene lo que el worker devuelve al analizar mientras `window.glosaHold` diga. Se suelta con
 * `release`; con `"fail"`, como un análisis que ha fallado.
 */
/** Lo que las pruebas dejan en `window` para mandar en la página. */
type Hooks = {
  glosaHold?: boolean;
  glosaHeld: ((fail: boolean) => void)[];
  glosaFull?: boolean;
  glosaLive: Element[];
};

const holdAnalysis = (page: Page) =>
  page.addInitScript(() => {
    const Real = window.Worker;
    const held: ((fail: boolean) => void)[] = [];
    Object.assign(window, { glosaHeld: held });
    window.Worker = class extends Real {
      override set onmessage(listener: ((event: MessageEvent) => void) | null) {
        super.onmessage =
          listener &&
          ((event: MessageEvent) => {
            const data = event.data as { jobId?: string; payload?: { kind?: string } };
            const hold = (window as unknown as Hooks).glosaHold;
            if (data?.payload?.kind !== "project" || !hold) return listener.call(this, event);
            const failure = { type: "failure", jobId: data.jobId, code: "internal", params: {} };
            held.push((fail) =>
              listener.call(this, fail ? ({ data: failure } as MessageEvent) : event),
            );
          });
      }
    };
  });

async function release(page: Page, fail = false) {
  await expect
    .poll(() => page.evaluate(() => (window as unknown as Hooks).glosaHeld.length))
    .toBe(1);
  await page.evaluate((value) => {
    const hooks = window as unknown as Hooks;
    hooks.glosaHold = false;
    hooks.glosaHeld.pop()?.(value);
  }, fail);
}

/** Con `uno` guardado, abre `dos`, pide analizarlo y deja el análisis en marcha. */
async function analyzingSecond(page: Page) {
  await holdAnalysis(page);
  await openHome(page);
  const first = await analyzed(page, "uno", one);
  await toHome(page);
  await openFolder(page, two, "dos");
  await page.evaluate(() => {
    (window as unknown as Hooks).glosaHold = true;
  });
  await page.getByRole("button", { name: "Analizar", exact: true }).click();
  await expect(heading(page, "Analizando")).toBeVisible();
  return first;
}

const content = (page: Page) => page.locator("#contenido");

/** A la portada y de ahí al guardado anterior, con Atrás. */
async function backToFirst(page: Page, first: string) {
  await page.goBack();
  await expect(page.getByRole("button", { name: "Abrir el ejemplo" })).toBeVisible();
  await page.goBack();
  await expect.poll(() => projectId(page)).toBe(first);
}

/** Dos pasos adelante: la portada y la revisión de `dos`. */
async function forwardToSecond(page: Page) {
  await page.goForward();
  await expect(page.getByRole("button", { name: "Abrir el ejemplo" })).toBeVisible();
  await page.goForward();
}

test("64: a running analysis is not cut by going back to a saved project", async ({ page }) => {
  const first = await analyzingSecond(page);
  await backToFirst(page, first);
  await expect(heading(page, "Analizando")).toBeVisible();
  await release(page);
  // Al acabar manda la dirección, y la entrada sigue siendo la de `uno`.
  await expect(heading(page, "Referencia")).toBeVisible();
  await expect(content(page).getByText("alfa.ts").first()).toBeVisible();
  expect(projectId(page)).toBe(first);
  // `dos` no se ha tirado: está con sus archivos.
  await forwardToSecond(page);
  await expect(content(page).getByText("beta.ts").first()).toBeVisible();
  await expect(page.getByText(SAVED)).toBeVisible();
  await goToSection(page, "Revisión");
  await expect(heading(page, REVIEW)).toBeVisible();
});

test("64: a failed analysis keeps the loaded files", async ({ page }) => {
  const first = await analyzingSecond(page);
  await release(page, true);
  await expect(heading(page, "El análisis no ha terminado")).toBeVisible();
  await backToFirst(page, first);
  await expect(content(page).getByText("alfa.ts").first()).toBeVisible();
  await forwardToSecond(page);
  await expect(heading(page, "El análisis no ha terminado")).toBeVisible();
  await page.getByRole("button", { name: "Volver a la revisión" }).click();
  await expect(content(page).getByText("beta.ts").first()).toBeVisible();
});

test("64: a review not yet analyzed comes back with forward", async ({ page }) => {
  await openHome(page);
  const first = await analyzed(page, "uno", one);
  await toHome(page);
  await openFolder(page, two, "dos");
  await backToFirst(page, first);
  await expect(content(page).getByText("alfa.ts").first()).toBeVisible();
  await forwardToSecond(page);
  await expect(heading(page, REVIEW)).toBeVisible();
  await expect(content(page).getByText("beta.ts").first()).toBeVisible();
});

/** Sin sitio para guardar mientras `window.glosaFull` diga. */
const fullDatabase = (page: Page) =>
  page.addInitScript(() => {
    const add = IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add = function (value: unknown, key?: IDBValidKey) {
      if ((window as unknown as Hooks).glosaFull)
        throw new DOMException("sin sitio", "QuotaExceededError");
      return add.call(this, value, key);
    };
  });

const full = (page: Page, value: boolean) =>
  page.evaluate((next) => {
    (window as unknown as Hooks).glosaFull = next;
  }, value);

const NO_ROOM = "no queda sitio en el navegador";

async function unsaved(page: Page, name: string, files: Record<string, string>) {
  await openFolder(page, files, name);
  await analyzeToReference(page);
  await expect(page.getByText(NO_ROOM)).toBeVisible();
}

test("64: a project that could not be saved comes back with its README", async ({ page }) => {
  await fullDatabase(page);
  await openHome(page);
  await analyzed(page, "dos", two);
  await toHome(page);
  await full(page, true);
  await unsaved(page, "uno", one);
  await goToSection(page, "README");
  await page
    .getByRole("button", { name: /^Editar / })
    .first()
    .click();
  await page.getByRole("textbox").first().fill("Escrito sin guardar");
  await toHome(page);
  await page.getByRole("button", { name: "Abrir dos", exact: true }).click();
  await expect(content(page).getByText("beta.ts").first()).toBeVisible();

  // La portada y el README de `uno`, que se apuntó sin identificador.
  await page.goBack();
  await expect(page.getByRole("button", { name: "Abrir el ejemplo" })).toBeVisible();
  await page.goBack();
  await expect(heading(page, "README")).toBeVisible();
  await expect(page.getByRole("textbox").first()).toHaveValue("Escrito sin guardar");
  await expect(page.getByText(NO_ROOM)).toBeVisible();
  // Y su referencia, que se apuntó con el identificador que no llegó a guardarse.
  await page.goBack();
  await expect(content(page).getByText("alfa.ts").first()).toBeVisible();
  await expect(page.getByText(NO_ROOM)).toBeVisible();
  // Adelante, `dos` otra vez.
  for (let step = 0; step < 3; step++) await page.goForward();
  await expect(content(page).getByText("beta.ts").first()).toBeVisible();
});

test("64: the entry of a project no longer in memory never shows another", async ({ page }) => {
  await fullDatabase(page);
  await openHome(page);
  await full(page, true);
  await unsaved(page, "uno", one);
  await goToSection(page, "README");
  await expect(heading(page, "README")).toBeVisible();
  for (const [name, files] of [
    ["dos", two],
    ["tres", { "gamma.ts": "export const gamma = 3;\n" }],
  ] as const) {
    await toHome(page);
    await unsaved(page, name, files);
  }
  // De la referencia de `tres` al README de `uno`, que ya no está en ningún sitio. Entre medias:
  // la revisión de `tres`, la portada, la referencia y la revisión de `dos` y otra vez la portada.
  const home = page.getByRole("button", { name: "Abrir el ejemplo" });
  for (const at of [
    heading(page, REVIEW),
    home,
    heading(page, "Referencia"),
    heading(page, REVIEW),
    home,
  ]) {
    await page.goBack();
    await expect(at).toBeVisible();
  }
  await page.goBack();
  await expect.poll(() => new URL(page.url()).hash).toBe("#vista=readme");
  await expect(heading(page, "Este proyecto ya no está en memoria")).toBeVisible();
  await expect(page.getByText("gamma.ts")).toHaveCount(0);
});

test("64: back after analyzing again keeps the files of the second analysis", async ({ page }) => {
  await openHome(page);
  const first = await analyzed(page, "uno", one);
  await goToSection(page, "Revisión");
  await expect(heading(page, REVIEW)).toBeVisible();
  await analyzeToReference(page);
  await expect.poll(() => projectId(page)).not.toBe(first);
  await expect(page.getByText(SAVED)).toBeVisible();
  const second = projectId(page);
  // La revisión de la segunda y, antes, la referencia de la primera.
  await page.goBack();
  await page.goBack();
  await expect.poll(() => projectId(page)).toBe(first);
  await expect(heading(page, "Referencia")).toBeVisible();
  await page.goForward();
  await expect.poll(() => projectId(page)).toBe(second);
  await expect(heading(page, REVIEW)).toBeVisible();
});

test("71: after reloading, a line left at the top stays at the top", async ({ page }) => {
  const long = Array.from({ length: 200 }, (_, at) => `export const v${at} = ${at};`).join("\n");
  await openHome(page);
  await analyzed(page, "largo", { "largo.ts": `${long}\n`, "otro.ts": "export const b = 1;\n" });
  await follow(page, "#vista=referencia&modulo=largo.ts");
  await expect(heading(page, "largo.ts")).toBeVisible();
  const position = () => page.evaluate(() => Math.round(window.scrollY));
  await page.evaluate(() => {
    location.hash = `${location.hash.slice(1).replace("&proyecto", "&linea=150&proyecto")}`;
  });
  await expect.poll(position).toBeGreaterThan(0);
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect.poll(position).toBe(0);
  await follow(page, "#vista=referencia&modulo=otro.ts");
  await expect(heading(page, "otro.ts")).toBeVisible();
  await page.reload();
  await expect(heading(page, "otro.ts")).toBeVisible();
  await page.goBack();
  await expect(heading(page, "largo.ts")).toBeVisible();
  await expect(page.locator('[data-line="150"]').first()).toBeAttached();
  await expect.poll(position).toBe(0);
});

test("71: past the limit of history changes the page still works", async ({ page }) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await openHome(page);
  await analyzed(page, "uno", one);
  // WebKit admite 100 en 10 s: con 130 cambios se pasa seguro.
  const done = await page.evaluate(async () => {
    let changes = 0;
    for (let at = 0; at < 130; at++) {
      const view = at % 2 ? "cobertura" : "resumen";
      document.querySelector<HTMLAnchorElement>(`header a[href^="#vista=${view}"]`)?.click();
      await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve)));
      if (location.hash.startsWith(`#vista=${view}`)) changes += 1;
    }
    return changes;
  });
  expect(errors).toEqual([]);
  expect(done).toBe(130);
  await expect(heading(page, "Cobertura")).toBeVisible();
  await follow(page, "#vista=exportar");
  await expect(heading(page, "Exportar")).toBeVisible();
});

/** Un módulo largo, abierto. */
async function longModule(page: Page) {
  const long = Array.from({ length: 200 }, (_, at) => `export const v${at} = ${at};`).join("\n");
  await openHome(page);
  await analyzed(page, "largo", { "largo.ts": `${long}\n` });
  await follow(page, "#vista=referencia&modulo=largo.ts");
  await expect(heading(page, "largo.ts")).toBeVisible();
  await expect(page.locator("[data-line]").first()).toBeVisible();
}

test("71: leaving by a link right after scrolling keeps the position", async ({ page }) => {
  await longModule(page);
  // Seguidas, sin dar tiempo a que se apunte nada.
  await page.evaluate(() => {
    window.scrollTo(0, 500);
    document.querySelector<HTMLAnchorElement>('header a[href="/"]')?.click();
  });
  await expect(page.getByRole("button", { name: "Abrir el ejemplo" })).toBeEnabled();
  await page.goBack();
  await expect(heading(page, "largo.ts")).toBeVisible();
  // Con margen: si la página cambia un píxel de alto al asentarse, el navegador mueve la posición.
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeCloseTo(500, -1);
});

test("71: back right after scrolling, reloading and forward, keeps the position", async ({
  page,
}) => {
  await longModule(page);
  await page.evaluate(() => {
    window.scrollTo(0, 500);
    history.back();
  });
  await expect(heading(page, "Referencia")).toBeVisible();
  await page.reload();
  await expect(heading(page, "Referencia")).toBeVisible();
  await page.goForward();
  await expect(heading(page, "largo.ts")).toBeVisible();
  // Con margen: si la página cambia un píxel de alto al asentarse, el navegador mueve la posición.
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeCloseTo(500, -1);
});

test.describe("159: without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("the project page does not say it is loading", async ({ page }) => {
    await page.goto("/proyecto");
    await expect(page.getByRole("banner")).toBeVisible();
    await expect(page.getByText("Cargando…")).toBeHidden();
  });
});

test("159: if the code does not arrive, the page says so and offers a way out", async ({
  page,
}) => {
  const stuck = page.getByText("Si no cambia, recarga la página");
  await page.route(/_next\/static\/.*\.js/, (route) => route.abort());
  await page.goto("/proyecto");
  await expect(heading(page, "Cargando…")).toBeVisible();
  // No de entrada: cargar tarda un poco.
  await expect(stuck).toBeHidden();
  await expect(stuck).toBeVisible({ timeout: 20_000 });
  await page.getByRole("link", { name: "Volver al inicio" }).click();
  await expect(page).toHaveURL(/\/$/);
});

test("121: on a reopened project the deletion is announced", async ({ page, context }) => {
  await openHome(page);
  await analyzed(page, "uno", one);
  await page.reload();
  await expect(heading(page, "Referencia")).toBeVisible();
  // Las zonas que anuncian y están antes de que pase nada.
  await page.evaluate(() => {
    (window as unknown as Hooks).glosaLive = [
      ...document.querySelectorAll("#contenido [aria-live]"),
    ];
  });
  const other = await context.newPage();
  await openHome(other);
  await other.getByRole("button", { name: "Borrar todos" }).click();
  await other.getByRole("button", { name: /^Sí/ }).click();
  const notice = page.getByText(/se ha borrado en otra pestaña/);
  await expect(notice).toBeVisible();
  expect(
    await notice.evaluate((node) =>
      (window as unknown as Hooks).glosaLive.includes(node.closest("[aria-live]") as Element),
    ),
  ).toBe(true);
});

test("175: README and export with the text at 200 % do not scroll sideways", async ({ page }) => {
  await openHome(page);
  await openSample(page);
  await analyzeToReference(page);
  await textSize(page, "200%");
  const overflow = () =>
    page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  for (const width of [320, 360]) {
    await page.setViewportSize({ width, height: 780 });
    await goToSection(page, "README");
    await expect(page.locator("[data-section], article").first()).toBeVisible();
    await expect.soft.poll(overflow, `README a ${width} px`).toBeLessThanOrEqual(0);
    await page.getByRole("radio", { name: /^Hacer uno nuevo/ }).check();
    await expect(page.locator("[data-section]").first()).toBeVisible();
    await expect.soft.poll(overflow, `README nuevo a ${width} px`).toBeLessThanOrEqual(0);
    await goToSection(page, "Exportar");
    await expect(heading(page, "Exportar")).toBeVisible();
    await expect.soft.poll(overflow, `Exportar a ${width} px`).toBeLessThanOrEqual(0);
  }
});

const ZIP = fileURLToPath(new URL("../../../fixtures/github/slugify-main.zip", import.meta.url));
/** Un segundo exacto: así deja la fecha quien descomprime un zip. */
const WHOLE_SECOND = 1_798_000_000;

test("174: a zip dated on a whole second opens every one of 20 times", async ({ page }, info) => {
  test.setTimeout(180_000);
  const copy = info.outputPath("copia.zip");
  copyFileSync(ZIP, copy);
  utimesSync(copy, WHOLE_SECOND, WHOLE_SECOND);
  const failed: number[] = [];
  for (let at = 1; at <= 20; at++) {
    await openHome(page);
    await page.getByTestId("zip-input").setInputFiles(copy);
    const review = heading(page, REVIEW);
    // El aviso de que no se ha abierto, sea cual sea su texto.
    const error = page.getByText(/No se (puede|ha podido) leer/);
    await expect(review.or(error).first()).toBeVisible({ timeout: 20_000 });
    if (!(await review.isVisible())) failed.push(at);
  }
  expect(failed).toEqual([]);
});

test("174: and so are read all the files of a folder dated like that", async ({ page }, info) => {
  const folder = info.outputPath("fechas");
  mkdirSync(folder, { recursive: true });
  for (let at = 0; at < 30; at++) {
    const file = `${folder}/m${at}.ts`;
    writeFileSync(file, `export const v${at} = ${at};\n`);
    utimesSync(file, WHOLE_SECOND, WHOLE_SECOND);
  }
  await openHome(page);
  await page.getByTestId("folder-input").setInputFiles(folder);
  await expect(heading(page, REVIEW)).toBeVisible();
  await page.getByRole("button", { name: "Analizar", exact: true }).click();
  await showSummary(page);
  await expect(count(page, "Símbolos")).toHaveText("30");
});
