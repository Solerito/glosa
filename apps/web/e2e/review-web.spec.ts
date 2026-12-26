/** Fallos del repaso (3.9) de navegación, estado y foco. Cada prueba lleva el número del suyo. */
import type { Page } from "@playwright/test";
import {
  analyzeToReference,
  goToSection,
  heading,
  openBare,
  openFolder,
  openHome,
  openSample,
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
  await expect.poll(position).toBe(500);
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
