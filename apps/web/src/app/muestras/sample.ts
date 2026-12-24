import type { CodeLine } from "../../components/annotated-code";

// El ejemplo `slug.js` de la maqueta. `[k|…]` palabra clave o comentario, `[d|…]` declaración.
const SLUG = [
  "[k|const] [d|MAX_LENGTH] = 60;",
  "",
  "[k|/**]",
  "[k| * Convierte un título en un identificador para URL.]",
  "[k| * @param {string} title]",
  "[k| * @returns {string}]",
  "[k| */]",
  "[k|export function] [d|slugify](title) {",
  "  [k|return] title",
  '    .normalize("NFD")',
  '    .replace(/\\p{Diacritic}/gu, "")',
  "    .toLowerCase()",
  '    .replace(/[^a-z0-9]+/g, "-")',
  '    .replace(/^-|-$/g, "")',
  "    .slice(0, MAX_LENGTH);",
  "}",
  "",
  "[k|export class] [d|SlugRegistry] {",
  "  #used = [k|new] Set();",
  "",
  "  [d|unique](title) {",
  "    [k|const] base = slugify(title);",
  "    [k|let] slug = base;",
  // biome-ignore lint/suspicious/noTemplateCurlyInString: es el código de ejemplo, tal cual.
  "    [k|for] ([k|let] n = 2; [k|this].#used.has(slug); n++) slug = `${base}-${n}`;",
  "    [k|this].#used.add(slug);",
  "    [k|return] slug;",
  "  }",
  "}",
];

const MARK = /\[([kd])\|([^\]]*)\]/g;

export function toLine(source: string): CodeLine {
  const segments: CodeLine["segments"] = [];
  let at = 0;
  for (const match of source.matchAll(MARK)) {
    const [whole, kind, text = ""] = match;
    if (match.index > at) segments.push({ text: source.slice(at, match.index), tone: "plain" });
    segments.push({ text, tone: kind === "d" ? "strong" : "quiet" });
    at = match.index + whole.length;
  }
  if (at < source.length) segments.push({ text: source.slice(at), tone: "plain" });
  return { segments };
}

export const slugLines = SLUG.map(toLine);

export const shortLines = SLUG.slice(20, 26).map(toLine);

export const manyLines = Array.from({ length: 300 }, (_, index) =>
  toLine(`[k|const] [d|value${index + 1}] = ${index + 1};`),
);

export const longLine = [
  toLine("[k|const] [d|list] = ["),
  toLine(`  ${'"abcdefghi", '.repeat(154)}`.slice(0, 2000)),
  toLine("];"),
];

// Una función con tres pasos: una nota para todo y una para cada paso, dentro de ella.
export const nestedLines = [
  "[k|export function] [d|groupByFolder](files) {",
  "  [k|const] folders = [k|new] Map();",
  "",
  "  [k|const] readable = files.filter((file) => {",
  "    [k|if] (file.size > MAX_SIZE) [k|return] false;",
  '    [k|if] (file.path.includes("node_modules/")) [k|return] false;',
  "    [k|return] EXTENSIONS.test(file.path);",
  "  });",
  "",
  "  [k|for] ([k|const] file [k|of] readable) {",
  '    [k|const] end = file.path.lastIndexOf("/");',
  '    [k|const] parent = end === -1 ? "." : file.path.slice(0, end);',
  "    [k|if] (!folders.has(parent)) folders.set(parent, []);",
  "    folders.get(parent).push(file);",
  "  }",
  "",
  "  [k|// Un proyecto sin nada que leer no es un error.]",
  "  [k|if] (folders.size === 0) {",
  "    [k|return] [];",
  "  }",
  "",
  "  [k|// El orden no depende de cómo llegaron los archivos.]",
  '  [k|const] byName = (a, b) => a.localeCompare(b, "es");',
  "  [k|const] names = [...folders.keys()].sort(byName);",
  "",
  "  [k|const] sizeOf = (list) => list.reduce((sum, file) => sum + file.size, 0);",
  "  [k|return] names.map((name) => {",
  "    [k|const] inside = folders.get(name);",
  "    inside.sort((a, b) => byName(a.path, b.path));",
  "    [k|return] {",
  "      name,",
  "      files: inside,",
  "      size: sizeOf(inside),",
  "    };",
  "  });",
  "}",
].map(toLine);

export const longName = `${"componente-con-un-nombre-muy-largo-".repeat(6).slice(0, 197)}.ts`;
