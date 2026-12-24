// Abre lo exportado y comprueba sus enlaces con las reglas de títulos de GitHub, escritas aquí
// aparte de las del motor.
import { strFromU8, unzipSync } from "fflate";
import { type ExportOptions, exportProject, type StoredProject } from "../src";

export const OPTIONS: ExportOptions = {
  format: "markdown",
  include: { reference: true, diagrams: false },
  readme: null,
};

export function pages(project: StoredProject, options: Partial<ExportOptions> = {}) {
  const result = exportProject(project, { ...OPTIONS, ...options });
  if (!result.ok) throw new Error(result.reason);
  return new Map(
    Object.entries(unzipSync(result.bytes)).map(([name, bytes]) => [name, strFromU8(bytes)]),
  );
}

/** El texto sin los bloques de código. */
export function outsideFences(markdown: string): string[] {
  const lines: string[] = [];
  let fence = "";
  for (const line of markdown.split("\n")) {
    const found = /^(`{3,})/.exec(line)?.[1];
    if (fence) {
      if (found && found.length >= fence.length && line === found) fence = "";
    } else if (found && !line.slice(found.length).includes("`")) fence = found;
    else lines.push(line);
  }
  if (fence) lines.push("VALLA SIN CERRAR");
  return lines;
}

/** El texto de un título, sin las comillas de su código. */
function headingText(line: string): string {
  const text = line.replace(/^#+ /, "");
  const found = /^(`+)(?!`)(.*?)(?<!`)\1(?!`)(.*)$/.exec(text);
  if (!found) return text;
  const [, , inner = "", rest = ""] = found;
  const isPadded = inner.startsWith(" ") && inner.endsWith(" ");
  return (isPadded ? inner.slice(1, -1) : inner) + rest;
}

export function anchorsOf(markdown: string): Set<string> {
  const anchors = new Set<string>();
  for (const line of outsideFences(markdown)) {
    if (!/^#{1,6} /.test(line)) continue;
    const base = headingText(line)
      .toLowerCase()
      .replace(/[^\p{L}\p{M}\p{Nd}\p{Pc} -]/gu, "")
      .replaceAll(" ", "-");
    let slug = base;
    for (let n = 1; anchors.has(slug); n += 1) slug = `${base}-${n}`;
    anchors.add(slug);
  }
  return anchors;
}

/** Sin el código en línea. Los escapes van de dos en dos: tras una barra escapada sí empieza código. */
export const withoutCode = (line: string): string =>
  line.replace(/\\[\s\S]|(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)/g, (match) =>
    match.startsWith("\\") ? match : "C",
  );

/** Los destinos de los enlaces que no están dentro de código. */
export function linksOf(markdown: string): string[] {
  return outsideFences(markdown).flatMap((line) => {
    return [...withoutCode(line).matchAll(/(?<!\\)\]\(([^()\s]*)\)/g)].map(
      (match) => match[1] ?? "",
    );
  });
}

export function brokenLinks(files: Map<string, string>): string[] {
  const broken: string[] = [];
  for (const [name, markdown] of files) {
    for (const link of linksOf(markdown)) {
      if (/^(https?:|mailto:)/.test(link)) continue;
      const [path = "", anchor] = link.split("#");
      const target = path
        ? new URL(path, `https://zip/${name.split("/").map(encodeURIComponent).join("/")}`).pathname
        : null;
      const file = target === null ? name : decodeURIComponent(target.slice(1));
      const page = files.get(file);
      // Un ancla vacía no lleva a ningún título.
      const isDead = anchor === "" || (anchor !== undefined && !anchorsOf(page ?? "").has(anchor));
      if (page === undefined || isDead) {
        broken.push(`${name} -> ${link}`);
      }
    }
  }
  return broken;
}
