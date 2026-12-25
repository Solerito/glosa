/** El JavaScript que pide la portada al cargar (R12 de la 1.12; `PLAN.md` 4.5). */
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { openHome } from "./app.ts";
import { expect, test } from "./fixtures.ts";

const LIMIT = 200_000;
const chunks = fileURLToPath(new URL("../.next/static/chunks/", import.meta.url));

/**
 * Un texto de `fflate`, otro que solo escribe el generador de Markdown, los de las dos librerías de
 * la vista previa (R22 de la 2.3) el de la comparación (2.4) y el de dagre (2.8).
 *
 * Los `texts of …` son una frase de cada `src/texts/es-<pantalla>.ts`: si llega a la portada, algo de
 * lo que ella carga importa ese archivo o se ha vuelto a juntar en `es`. Cada archivo nuevo, aquí.
 */
const NOT_ON_HOME = {
  fflate: "invalid distance",
  markdown: "Hereda la documentaci",
  "markdown-it": "preset, can't be empty",
  dompurify: "SAFE_FOR_TEMPLATES",
  diff: "oneChangePerToken",
  dagre: "Cannot set parent in a non-compound graph",
  "texts of a project": "Uniendo los archivos",
  "texts of the reference": "Preparando la referencia",
  "texts of the README": "Unir con el tuyo",
  "texts of export": "Lo que lleva el zip",
  "texts of privacy": "Lo que guarda el servidor de Glosa",
  "texts of diagrams": "Colocando el diagrama",
};

/** El tope, aparte para poder darle una medida que no lo cumpla. */
function withinBudget(bytes: number) {
  expect(bytes, "bytes de JavaScript inicial de /").toBeLessThanOrEqual(LIMIT);
}

test("R12: the check can fail, one byte over the limit", () => {
  expect(() => withinBudget(LIMIT)).not.toThrow();
  expect(() => withinBudget(LIMIT + 1)).toThrow(/bytes de JavaScript inicial/);
});

test("R12: the home page stays under 200 kB of JavaScript", async ({ page }, info) => {
  test.skip(info.project.name !== "chromium", "Solo Chromium da los tamaños transferidos");
  const scripts: { url: string; bytes: Promise<number>; encoding: string | undefined }[] = [];
  page.on("requestfinished", (request) => {
    if (request.resourceType() !== "script") return;
    scripts.push({
      url: request.url(),
      bytes: request.sizes().then((sizes) => sizes.responseBodySize),
      encoding: undefined,
    });
  });
  const encodings = new Map<string, string | undefined>();
  page.on("response", (response) => {
    encodings.set(response.url(), response.headers()["content-encoding"]);
  });

  await openHome(page);
  await page.waitForLoadState("networkidle");

  let total = 0;
  for (const { url, bytes } of scripts) {
    const size = await bytes;
    // Sin comprimir, la cifra no sería la que dice el presupuesto. Next deja así lo diminuto.
    if (!encodings.get(url)) expect(size, url).toBeLessThan(2048);
    total += size;
  }
  info.annotations.push({ type: "initial-js", description: `${total} bytes` });
  console.log(`JavaScript inicial de /: ${(total / 1000).toFixed(1)} kB`);
  expect(total).toBeGreaterThan(50_000);
  withinBudget(total);

  for (const [what, marker] of Object.entries(NOT_ON_HOME)) {
    const holding = readdirSync(chunks).filter((file) =>
      readFileSync(`${chunks}${file}`, "utf8").includes(marker),
    );
    // Si nadie lo lleva, la marca ya no sirve y la prueba no diría nada.
    expect(holding.length, `ningún trozo con ${what}`).toBeGreaterThan(0);
    for (const file of holding) {
      expect(
        scripts.filter(({ url }) => url.endsWith(`/${file}`)),
        `${what} llega a la portada`,
      ).toEqual([]);
    }
  }
});
