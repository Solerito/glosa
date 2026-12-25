/** Las capturas de `docs/capturas/2.9/`. Solo con `GLOSA_CAPTURES=1`. */
import { fileURLToPath } from "node:url";
import { goToSection } from "./app.ts";
import { openProject, SHOP as PLAIN } from "./diagrams.ts";
import { chooseType, drawing, openFilters } from "./diagrams-screen.ts";
import { expect, test } from "./fixtures.ts";

const folder = fileURLToPath(new URL("../../../docs/capturas/2.9/", import.meta.url));

test.skip(!process.env.GLOSA_CAPTURES, "Falta GLOSA_CAPTURES");
test.skip(({ browserName, isMobile }) => browserName !== "chromium" || isMobile === true);

/** Con los cinco tipos: un ciclo, herencia, llamadas, tablas, dos partes y un servicio. */
const SHOP = {
  "docker-compose.yml": "services:\n  db:\n    image: postgres\n",
  "api/package.json": '{ "name": "api" }\n',
  "api/src/main.ts":
    'import { createOrder } from "./orders";\n\nexport function main() {\n  return createOrder();\n}\n',
  "api/src/orders.ts":
    'import { reserve } from "./stock";\nimport { Repository } from "./store";\n\nexport class OrderRepository extends Repository {\n  save() {\n    return reserve();\n  }\n}\n\nexport function createOrder() {\n  return new OrderRepository().save();\n}\n\nexport function total() {\n  return 1;\n}\n',
  "api/src/stock.ts":
    'import { total } from "./orders";\n\nexport function reserve() {\n  return total();\n}\n',
  "api/src/store.ts":
    "export interface Store {\n  save(): unknown;\n}\n\nexport abstract class Repository implements Store {\n  abstract save(): unknown;\n  find(id: string) {\n    return id;\n  }\n}\n",
  "api/prisma/schema.prisma":
    "model User {\n  id Int @id\n  name String\n  orders Order[]\n}\n\nmodel Order {\n  id Int @id\n  userId Int\n  user User @relation(fields: [userId], references: [id])\n}\n",
  "web/package.json": '{ "name": "web" }\n',
  "web/src/app.ts":
    'import { main } from "../../api/src/main";\n\nexport function start() {\n  return main();\n}\n',
};

const sizes = [
  { width: 1280, colorScheme: "light" },
  { width: 360, colorScheme: "dark" },
] as const;

for (const { width, colorScheme } of sizes) {
  const suffix = `${colorScheme === "dark" ? "-dark" : ""}-${width}.png`;

  test(`diagram screens at ${width} in ${colorScheme}`, async ({ browser }) => {
    const touch = width === 360;
    const context = await browser.newContext({
      viewport: { width, height: 800 },
      hasTouch: touch,
      isMobile: touch,
      baseURL: test.info().project.use.baseURL,
    });
    const page = await context.newPage();
    await page.emulateMedia({ colorScheme });
    const shot = async (name: string) => {
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({ path: `${folder}${name}${suffix}`, fullPage: true });
    };
    await openProject(page, SHOP);
    await goToSection(page, "Diagramas");
    await expect(drawing(page, "dependencias")).toBeVisible({ timeout: 30_000 });
    await shot("dependencias");

    await page.getByRole("button", { name: /^Ciclo de 2 módulos/ }).click();
    await shot("lista-de-ciclos");

    await chooseType(page, "Llamadas");
    await expect(page.getByText("Las que más relaciones tienen")).toBeVisible();
    await shot("llamadas-sin-funcion");
    await page.getByRole("button", { name: /^createOrder/ }).click();
    await expect(drawing(page, "llamadas")).toBeVisible();
    await shot("llamadas");

    if (width === 1280) {
      for (const [name, label] of [
        ["clases", "Clases"],
        ["entidades", "Entidades"],
        ["arquitectura", "Arquitectura"],
      ] as const) {
        await chooseType(page, label);
        await expect(drawing(page, name)).toBeVisible();
        await shot(name);
      }
    }
    await chooseType(page, "Dependencias");
    await openFilters(page);
    await page.getByRole("combobox", { name: "Carpeta" }).selectOption("web/src");
    await page.getByRole("checkbox", { name: "Enseñar paquetes externos" }).check();
    await expect(drawing(page, "dependencias")).toBeVisible();
    await expect(page.locator("[data-stale]")).toHaveCount(0);
    await shot("filtros");
    await context.close();
  });

  test(`empty diagram at ${width} in ${colorScheme}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.emulateMedia({ colorScheme });
    await openProject(page, PLAIN);
    await goToSection(page, "Diagramas");
    await chooseType(page, "Entidades");
    await expect(page.getByText(/No hay Prisma ni SQL|No se ha sacado/)).toBeVisible();
    await page.screenshot({ path: `${folder}vacio${suffix}`, fullPage: true });
  });
}
