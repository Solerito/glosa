/** Límites de la 1.10 sobre las pantallas de verdad. */
import { crc32 } from "node:zlib";
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { analyzeToReference, heading, openFolder, openHome } from "./app.ts";
import { expect, test } from "./fixtures.ts";

const main = (page: Page) => page.getByRole("main");
const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

async function folder(page: Page, files: Record<string, string>, width = 1360) {
  await page.setViewportSize({ width, height: 900 });
  await openHome(page);
  await openFolder(page, files);
  await analyzeToReference(page);
}

async function visit(page: Page, fragment: Record<string, string>) {
  await page.evaluate((value) => {
    window.location.hash = value;
  }, new URLSearchParams({ vista: "referencia", ...fragment }).toString());
}

async function open(page: Page, module: string, symbol: string) {
  await visit(page, { modulo: module });
  await main(page).getByRole("link", { name: symbol, exact: true }).first().click();
  await expect(heading(page, symbol)).toBeVisible();
}

/** Un .zip sin comprimir, con la carpeta de arriba que pone GitHub. */
function zip(files: Record<string, string>): Buffer {
  const local: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [path, text] of Object.entries(files)) {
    const name = Buffer.from(`repo-main/${path}`);
    const data = Buffer.from(text);
    const common = Buffer.alloc(26);
    common.writeUInt16LE(20, 0);
    common.writeUInt16LE(0x800, 2);
    common.writeUInt32LE(crc32(data), 10);
    common.writeUInt32LE(data.length, 14);
    common.writeUInt32LE(data.length, 18);
    common.writeUInt16LE(name.length, 22);
    const head = Buffer.alloc(4);
    head.writeUInt32LE(0x04034b50);
    local.push(head, common, name, data);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50);
    entry.writeUInt16LE(20, 4);
    common.copy(entry, 6);
    entry.writeUInt32LE(offset, 42);
    central.push(entry, name);
    offset += 30 + name.length + data.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(central.length / 2, 8);
  end.writeUInt16LE(central.length / 2, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, directory, end]);
}

test("R9: links to GitHub with hostile branch and paths, without Referer", async ({
  page,
  watch,
}) => {
  const bodies: unknown[] = [];
  await page.route("**/api/repo**", async (route) => {
    bodies.push(route.request().postDataJSON());
    await route.fulfill({
      status: 200,
      body: zip({ "mi carpeta/a #1 100% ñ.ts": "export function uno() {\n  return 1;\n}\n" }),
    });
  });
  await openHome(page);
  await page.getByLabel("O pega un repositorio público de GitHub").fill("duenio/repo");
  await page.getByLabel("Rama, etiqueta o commit (opcional)").fill("feature/á#1");
  await page.getByRole("button", { name: "Abrir repositorio" }).click();
  await expect(heading(page, "Revisa qué se va a leer")).toBeVisible();
  await analyzeToReference(page);
  await main(page).getByRole("link", { name: "a #1 100% ñ.ts", exact: true }).click();

  const links = main(page).getByRole("link", { name: /GitHub/ });
  const base =
    "https://github.com/duenio/repo/blob/feature/%C3%A1%231/mi%20carpeta/a%20%231%20100%25%20%C3%B1.ts";
  await expect(links.first()).toHaveAttribute("href", base);
  await expect(links.last()).toHaveAttribute("href", `${base}#L1-L3`);
  await expect(links.first()).toHaveAttribute("target", "_blank");
  await expect(links.first()).toHaveAttribute("rel", /noreferrer/);
  expect(bodies).toHaveLength(1);
  expect(new URL(page.url()).search).toBe("");
  expect(await watch.violations()).toEqual([]);
});

test("R10 R13: shows overloads together and inheritance both ways", async ({ page }) => {
  const doc = `/**\n${" * más\n".repeat(12)} */\n`;
  await folder(page, {
    "src/a.ts": [
      "export class Base {}",
      "export class Hija extends Base {}",
      "export function junta(a: string): void;",
      "export function junta(a: number): void;",
      "export function junta(a: unknown) {}",
      `export function lejos(a: string): void;\n${doc}export function lejos(a: unknown) {}`,
      "",
    ].join("\n"),
  });

  await open(page, "src/a.ts", "junta");
  await expect(main(page).locator(".annotated")).toHaveCount(1);
  await expect(main(page).getByText("function junta(a: number): void")).not.toHaveCount(0);

  await open(page, "src/a.ts", "lejos");
  await expect(main(page).locator(".annotated")).toHaveCount(2);

  await open(page, "src/a.ts", "Base");
  const inheritedBy = main(page).locator("section").filter({ hasText: "Heredan de aquí" });
  await inheritedBy.getByRole("link", { name: "Hija", exact: true }).click();
  await expect(heading(page, "Hija")).toBeFocused();
  await main(page)
    .locator("section")
    .filter({ hasText: "Hereda de" })
    .getByRole("link", { name: "Base", exact: true })
    .click();
  await expect(heading(page, "Base")).toBeFocused();
});

test("R16: separated overloads have no accessibility issues", async ({ page }) => {
  const gap = `/**\n${" * más\n".repeat(12)} */\n`;
  await folder(page, {
    "src/a.ts": `export function lejos(a: string): void;\n${gap}export function lejos(a: unknown) {}\n`,
  });
  await open(page, "src/a.ts", "lejos");
  await expect(main(page).locator(".annotated")).toHaveCount(2);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

const names = Array.from({ length: 300 }, (_, i) => `f${i}`);
const huge = {
  "src/muchas.ts": [
    ...names.map((name) => `export function ${name}() {}`),
    "export function llama() {",
    ...names.map((name) => `  ${name}();`),
    ...Array.from({ length: 2698 }, (_, i) => `  const v${i} = ${i};`),
    "}",
    "export class Grande {",
    ...Array.from({ length: 500 }, (_, i) => `  m${i}() {}`),
    "}",
    "",
  ].join("\n"),
};

test("R10 R11: handles 3000 lines, 300 calls and 500 members, and Back keeps the place", async ({
  page,
}) => {
  await folder(page, huge);
  await visit(page, { modulo: "src/muchas.ts" });
  for (const left of [202, 102, 2]) {
    await main(page)
      .getByRole("button", { name: `Ver más (quedan ${left})` })
      .click();
  }
  await main(page).getByRole("link", { name: "llama", exact: true }).click();
  await expect(main(page).getByText("3.000 líneas")).toBeVisible();
  const calls = main(page)
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "A quién llama" }) })
    .getByRole("listitem");
  await expect(calls).toHaveCount(100);
  await main(page).getByRole("button", { name: "Ver más (quedan 200)" }).click();
  await expect(calls).toHaveCount(200);

  const link = calls.nth(150).getByRole("link");
  await link.scrollIntoViewIfNeeded();
  const left = await page.evaluate(() => window.scrollY);
  await link.click();
  await expect(heading(page, "f150")).toBeFocused();
  await page.goBack();
  await expect(calls).toHaveCount(200);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeCloseTo(left, -2);
  await page.goForward();
  await expect(heading(page, "f150")).toBeFocused();

  await visit(page, { modulo: "src/muchas.ts" });
  for (const rest of [202, 102, 2]) {
    await main(page)
      .getByRole("button", { name: `Ver más (quedan ${rest})` })
      .click();
  }
  await main(page).getByRole("link", { name: "Grande", exact: true }).click();
  await expect(main(page).getByRole("link", { name: /^m\d+$/ })).toHaveCount(100);
  await expect(main(page).getByRole("button", { name: "Ver más (quedan 400)" })).toBeVisible();
});

test("R16: keeps the focus on the list when the last «Ver más» is pressed", async ({ page }) => {
  await folder(page, {
    "src/a.ts": `export class C {\n${Array.from({ length: 101 }, (_, i) => `  m${i}() {}`).join("\n")}\n}\n`,
  });
  await open(page, "src/a.ts", "C");
  const more = main(page).getByRole("button", { name: "Ver más (quedan 1)" });
  await more.focus();
  await more.press("Enter");
  await expect(main(page).getByRole("link", { name: "m100", exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe("BODY");
});

test("R2 R9: «Ver en el código» goes to the line also the second time", async ({ page }) => {
  await folder(page, {
    "src/a.ts": `${"// relleno\n".repeat(200)}export function alFinal() {}\n`,
  });
  await visit(page, { modulo: "src/a.ts" });
  const see = main(page).getByRole("link", { name: "Línea 201" });
  const line = main(page).locator('[data-line="201"]');
  await see.click();
  await expect(line).toBeInViewport();
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(line).not.toBeInViewport();
  await see.click();
  await expect(line).toBeInViewport();
});

test("R2 R3: a middle click opens another tab and leaves this one", async ({
  page,
  isMobile,
  browserName,
}) => {
  // El WebKit de Playwright no abre pestaña con el botón central, con ningún enlace.
  test.skip(isMobile || browserName === "webkit", "Sin botón central");
  await folder(page, { "src/secreto.ts": "export const a = 1;\n" });
  const tab = page.context().waitForEvent("page", { timeout: 10_000 });
  await main(page)
    .getByRole("link", { name: "secreto.ts", exact: true })
    .click({ button: "middle" });
  await (await tab).close();
  await expect(heading(page, "Referencia")).toBeVisible();
  expect(new URL(page.url()).hash).not.toContain("secreto");
});

test("R7 R12 R15: says what is missing, with no names in the title", async ({ page }) => {
  await folder(page, {
    "src/vacio.ts": "// nada\n",
    "src/a.ts": "export function igual(x) {}\n",
    "src/b.ts":
      "export function igual() {}\n/** Ver {@link igual}. */\nexport function otra() {}\n",
  });
  await visit(page, { modulo: "src/vacio.ts" });
  await expect(main(page).getByText("Sin documentar", { exact: true })).toBeVisible();
  await expect(main(page).locator(".annotated")).toBeVisible();
  await expect(page).toHaveTitle("Módulo · Glosa");
  await open(page, "src/a.ts", "igual");
  await expect(main(page).getByText("Tipo no escrito").first()).toBeVisible();
  await expect(page).toHaveTitle("Símbolo · Glosa");
  await open(page, "src/b.ts", "otra");
  await expect(main(page).getByText("Ver igual.")).toBeVisible();
  await expect(main(page).getByRole("link", { name: "igual", exact: true })).toHaveCount(0);
});

test("R8 R13: colors CRLF code with emojis, also after switching modules fast", async ({
  page,
}) => {
  const files = Object.fromEntries(
    Array.from({ length: 8 }, (_, i) => [
      `src/m${i}.ts`,
      `// 🎼🎼 ${i}\r\nexport const s${i} = "🎼é";\r\n`,
    ]),
  );
  await folder(page, files);
  for (let i = 0; i < 8; i += 1) await visit(page, { modulo: `src/m${i}.ts` });
  await visit(page, { modulo: "src/m0.ts" });
  await expect(heading(page, "m0.ts")).toBeVisible();
  const code = main(page).locator(".annotated");
  await code.scrollIntoViewIfNeeded();
  await expect(code.locator('[data-line="2"] .font-bold')).toContainText(["export"]);
  await expect(code.locator('[data-line="2"] .font-bold').last()).toHaveText(/"🎼é"/);
  await expect(code.locator('[data-line="1"] .text-faded').last()).toHaveText("// 🎼🎼 0");
});

test("R7 R16: a name of 300 characters at 360 px", async ({ page }) => {
  const long = "x".repeat(300);
  await folder(page, { "src/a.ts": `export function ${long}() {}\n` }, 360);
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  await open(page, "src/a.ts", long);
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  await expect(page.locator("body")).not.toContainText("undefined");
});

test("R6 R7: says when nobody can be named as handling an endpoint", async ({ page }) => {
  await folder(page, {
    "src/a.ts":
      'import express from "express";\nconst app = express();\napp.get("/citas", (req, res) => res.end());\n',
  });
  await expect(main(page).getByText("/citas")).toBeVisible();
  await expect(main(page).getByText("No se sabe qué función lo atiende")).toBeVisible();
  await expect(main(page).getByText("Lo atiende", { exact: true })).toHaveCount(0);
  await expect(main(page).getByRole("link", { name: "src/a.ts", exact: true })).toBeVisible();
});
