/** Abrir el zip descargado y comprobar sus enlaces, como los seguiría quien lo abre. */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import type { Page } from "@playwright/test";

// `fflate` es del motor; la web no depende de él.
const fromEngine = createRequire(new URL("../../../packages/engine/package.json", import.meta.url));
const { unzipSync, strFromU8 } = fromEngine("fflate") as {
  unzipSync: (bytes: Uint8Array) => Record<string, Uint8Array>;
  strFromU8: (bytes: Uint8Array) => string;
};

export interface Downloaded {
  name: string;
  pages: Map<string, string>;
}

/** Hace lo que sea que descarga y devuelve lo descargado. */
export async function download(page: Page, act: () => Promise<unknown>): Promise<Downloaded> {
  const [file] = await Promise.all([page.waitForEvent("download"), act()]);
  const entries = unzipSync(readFileSync(await file.path()));
  return {
    name: file.suggestedFilename(),
    pages: new Map(Object.entries(entries).map(([name, bytes]) => [name, strFromU8(bytes)])),
  };
}

/** Sin bloques ni trozos de código: lo de dentro no es un enlace. */
const prose = (text: string) =>
  text.replace(/^(`{3,}|~{3,}).*?^\1\s*$/gms, "").replace(/(`+)(?:(?!\1).)+?\1/g, "x");

/** Los nombres que GitHub da a los títulos de una página. */
function anchors(text: string): Set<string> {
  const found = new Set<string>();
  for (const [, title] of text
    .replace(/^(`{3,}|~{3,}).*?^\1\s*$/gms, "")
    .matchAll(/^#{1,6} (.*)$/gm)) {
    const slug = (title as string)
      .toLowerCase()
      .replace(/[^\p{L}\p{M}\p{Nd}\p{Pc} -]/gu, "")
      .replaceAll(" ", "-");
    let unique = slug;
    for (let n = 1; found.has(unique); n += 1) unique = `${slug}-${n}`;
    found.add(unique);
  }
  return found;
}

/** Los enlaces relativos que no llevan a un archivo o a un título que existan. */
export function brokenLinks({ pages }: Downloaded): { broken: string[]; checked: number } {
  const broken: string[] = [];
  let checked = 0;
  for (const [from, text] of pages) {
    for (const [, target] of prose(text).matchAll(/\]\(([^)\s]+)\)/g)) {
      if (/^[a-z][a-z0-9+.-]*:/i.test(target as string)) continue;
      checked += 1;
      const [file = "", anchor] = (target as string).split("#").map(decodeURIComponent);
      const to = file === "" ? from : path.posix.join(path.posix.dirname(from), file);
      const found = pages.get(to);
      if (found === undefined || (anchor !== undefined && !anchors(found).has(anchor))) {
        broken.push(`${from} -> ${target}`);
      }
    }
  }
  return { broken, checked };
}
