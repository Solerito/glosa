/** Lo que comparten las pruebas y las capturas del lienzo (2.8). */
import type { Page } from "@playwright/test";
import { analyzeToReference, goToSection, heading, openFolder, openHome } from "./app.ts";
import { expect } from "./fixtures.ts";

/** Una cadena con un ciclo, un archivo suelto y uno de prueba, que no sale. */
export const SHOP = {
  "main.ts": 'import { a } from "./orders";\nexport const main = () => a();\n',
  "orders.ts": 'import { b } from "./stock";\nexport const a = () => b();\n',
  "stock.ts": 'import { a } from "./orders";\nexport const b = () => a;\n',
  "alone.ts": "export const alone = 1;\n",
  "alone.test.ts": 'import { alone } from "./alone";\nexport const t = alone;\n',
};

/** `count` módulos en filas de diez, cada uno con hasta tres de la fila siguiente. */
export function grid(count: number, lines: number) {
  let left = lines;
  const files: Record<string, string> = {};
  for (let i = 0; i < count; i += 1) {
    const imports: string[] = [];
    for (const step of [10, 11, 9]) {
      if (left > 0 && i + step < count) {
        imports.push(`import "./m${i + step}";`);
        left -= 1;
      }
    }
    files[`m${i}.ts`] = `${imports.join("\n")}\nexport const v${i} = ${i};\n`;
  }
  return files;
}

export const canvas = (page: Page) => page.getByRole("group", { name: "Diagrama de dependencias" });
export const box = (page: Page, name: string) =>
  canvas(page).getByRole("link", { name: new RegExp(`^Módulo ${name}\\. `) });
/** La transformación del dibujo: dónde está y a qué tamaño. */
export const seen = (page: Page) =>
  page.locator(".dg-canvas > g").getAttribute("transform") as Promise<string>;

export async function openProject(page: Page, files: Record<string, string>) {
  await openHome(page);
  await openFolder(page, files, "tienda");
  await analyzeToReference(page);
}

export async function openDiagram(page: Page) {
  await goToSection(page, "Diagramas");
  await expect(heading(page, "Diagramas")).toBeVisible();
  await expect(canvas(page)).toBeVisible({ timeout: 30_000 });
}

/** El worker recibe los mensajes menos los de colocar: así no contesta. */
export const muteLayout = (page: Page) =>
  page.addInitScript(() => {
    const send = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (this: Worker, message: { type?: string }) {
      if (message?.type === "layout" && !(window as { answer?: boolean }).answer) return;
      send.call(this, message);
    } as Worker["postMessage"];
  });
