// Unir lo generado con el README que ya había (R17 a R24). Lo existente son trozos del original,
// que no se tocan: los separadores forman parte de lo que se añade.
import { trimBlankLines } from "./build";
import { type Heading, type Scan, scanMarkdown } from "./scan";
import { topicsOf } from "./titles";
import type { ReadmeChoice, ReadmeMergeEntry, ReadmeSection, ReadmeSectionId } from "./types";

const BOM = "\uFEFF";

interface Chunk {
  markdown: string;
  /** El título por el que empieza. */
  heading: Heading | null;
  /** Los que lleva dentro. */
  inner: Heading[];
}

/** Los trozos seguidos del original: cada uno empieza en un título de sección o superior. */
function split(source: string, { headings, isOpen, preambleEnd }: Scan): Chunk[] {
  // Con varios `#`, ellos son las secciones; si no, las hace `##`.
  const titles = headings.filter(({ level, isCuttable }) => level === 1 && isCuttable);
  const sectionLevel = titles.length > 1 ? 1 : 2;
  const cuts = headings.filter(({ level, isCuttable }) => isCuttable && level <= sectionLevel);

  const starts: { offset: number; heading: Heading | null }[] = cuts.map((heading) => ({
    offset: heading.offset,
    heading,
  }));
  if (source !== "" && starts[0]?.offset !== 0) starts.unshift({ offset: 0, heading: null });
  // La cabecera y los comentarios van aparte del texto que les siga antes del primer título.
  const isFollowed = preambleEnd < (starts[1]?.offset ?? source.length);
  if (preambleEnd > 0 && isFollowed) starts.splice(1, 0, { offset: preambleEnd, heading: null });
  // Con todo sin cerrar detrás de la marca de orden, lo añadido tiene que caber entre los dos.
  if (isOpen && starts.length === 1 && source.startsWith(BOM) && source.length > 1) {
    starts.push({ offset: 1, heading: null });
  }

  const chunks = starts.map(({ offset, heading }, at): Chunk => {
    const end = starts[at + 1]?.offset ?? source.length;
    return { markdown: source.slice(offset, end), heading, inner: [] };
  });
  let at = 0;
  for (const heading of headings) {
    while ((starts[at + 1]?.offset ?? source.length) <= heading.offset) at += 1;
    if (chunks[at]?.heading !== heading) chunks[at]?.inner.push(heading);
  }
  return chunks;
}

const isBlank = (chunk: Chunk | undefined) => chunk !== undefined && chunk.markdown.trim() === "";

/** El `#` de título o, si no lo hay, el texto de antes del primer título (R22). */
function introOf(
  chunks: readonly Chunk[],
  preamble: number,
  topics: (title: string) => ReadmeSectionId[],
): number {
  const titles = chunks.flatMap(({ heading }, at) => (heading?.level === 1 ? [at] : []));
  const [title] = titles;
  if (title !== undefined) {
    // Con varios, el primero es el título si no es el de una sección.
    const text = chunks[title]?.heading?.text ?? "";
    if (titles.length === 1 || topics(text).length === 0) return title;
  }
  return chunks.findIndex(
    (chunk, at) => at !== preamble && chunk.heading === null && !isBlank(chunk),
  );
}

/** Qué trozo va con cada sección: primero por el tema principal de su título. */
function pair(
  chunks: readonly Chunk[],
  ids: ReadonlySet<ReadmeSectionId>,
  intro: number,
  topics: (title: string) => ReadmeSectionId[],
): Map<ReadmeSectionId, number> {
  const pairs = new Map<ReadmeSectionId, number>();
  const taken = new Set<number>();
  if (intro >= 0) {
    taken.add(intro);
    if (ids.has("intro")) pairs.set("intro", intro);
  }
  const take = (id: ReadmeSectionId | undefined, at: number) => {
    if (id === undefined || taken.has(at) || !ids.has(id) || pairs.has(id)) return;
    pairs.set(id, at);
    taken.add(at);
  };
  const own = chunks.map(({ heading }) => (heading ? topics(heading.text) : []));
  for (const [at, [primary]] of own.entries()) take(primary, at);
  for (const [at, found] of own.entries()) for (const id of found) take(id, at);
  return pairs;
}

/** El primer título que trata cada tema, esté donde esté (R23). */
function coverage(
  chunks: readonly Chunk[],
  intro: number,
  topics: (title: string) => ReadmeSectionId[],
): Map<ReadmeSectionId, { title: string; at: number }> {
  const covered = new Map<ReadmeSectionId, { title: string; at: number }>();
  for (const [at, { heading, inner }] of chunks.entries()) {
    // Las palabras del título del documento son su nombre, no un tema.
    const headings = heading && at !== intro ? [heading, ...inner] : inner;
    for (const { text } of headings) {
      for (const id of topics(text)) {
        if (!covered.has(id)) covered.set(id, { title: text, at });
      }
    }
  }
  return covered;
}

export function mergeReadme(
  existing: string,
  sections: readonly ReadmeSection[],
): ReadmeMergeEntry[] {
  const scan = scanMarkdown(existing);
  const chunks = split(existing, scan);
  const known = new Map<string, ReadmeSectionId[]>();
  const topics = (title: string) => {
    let found = known.get(title);
    if (!found) {
      found = topicsOf(title);
      known.set(title, found);
    }
    return found;
  };

  const byId = new Map(sections.map((section) => [section.id, section]));
  // El trozo de la cabecera y los comentarios, que es el primero.
  const preamble = scan.preambleEnd > 0 ? 0 : -1;
  const intro = introOf(chunks, preamble, topics);
  const pairs = pair(chunks, new Set(byId.keys()), intro, topics);
  const covered = coverage(chunks, intro, topics);

  // Cada sección que falta va detrás del trozo de la que la precede (R19); `-1` es el principio.
  const after = new Map<number, ReadmeMergeEntry[]>();
  const place = (anchor: number, entry: ReadmeMergeEntry) => {
    const bucket = after.get(anchor);
    if (bucket) bucket.push(entry);
    else after.set(anchor, [entry]);
  };
  // Delante de la cabecera YAML o de la marca de orden no se escribe.
  const start = preamble === 0 || isBlank(chunks[0]) ? 0 : -1;
  let previous: number | null = null;
  let closing: ReadmeMergeEntry | null = null;
  for (const section of byId.values()) {
    const own = pairs.get(section.id);
    if (own !== undefined) {
      previous = own;
      continue;
    }
    const cover = covered.get(section.id);
    const isAdded = !cover && section.state !== "empty";
    const fallback = intro >= 0 ? intro : start;
    const anchor: number = section.id === "intro" ? start : (previous ?? fallback);
    const entry: ReadmeMergeEntry = {
      id: `g-${section.id}`,
      existing: null,
      generated: section,
      coveredBy: cover ? { entryId: `e${cover.at}`, heading: cover.title } : null,
      choice: isAdded ? "generated" : "existing",
    };
    // La licencia cierra el documento.
    if (section.id === "license") {
      closing = entry;
      continue;
    }
    place(anchor, entry);
    if (cover) previous = cover.at;
    else if (isAdded) previous = anchor;
  }

  const last = chunks.length - 1;
  if (closing) place(last, closing);

  // Lo que se queda abierto está en el último trozo: lo de detrás pasa delante (R24).
  const trapped = scan.isOpen ? after.get(last) : undefined;
  if (trapped) {
    after.set(last - 1, [...(after.get(last - 1) ?? []), ...trapped]);
    after.delete(last);
  }

  const paired = new Map([...pairs].map(([id, at]) => [at, byId.get(id) ?? null]));
  const entries = [...(after.get(-1) ?? [])];
  for (const [at, { heading, markdown }] of chunks.entries()) {
    entries.push({
      id: `e${at}`,
      existing: { heading: heading?.text ?? null, markdown },
      generated: paired.get(at) ?? null,
      coveredBy: null,
      choice: "existing",
    });
    for (const entry of after.get(at) ?? []) entries.push(entry);
  }
  return entries;
}

/** Los saltos de línea del espacio en blanco con el que acaba `text`. */
function trailingBreaks(text: string): number {
  let at = text.length;
  while (at > 0 && " \t\r\n".includes(text.charAt(at - 1))) at -= 1;
  return text.slice(at).match(/\r\n?|\n/g)?.length ?? 0;
}

/** El último renglón es de una lista, o puede serlo. */
function isInList(text: string): boolean {
  const line = text.slice(Math.max(text.lastIndexOf("\n"), text.lastIndexOf("\r")) + 1);
  return /^(?:[ \t]|(?:[-+*]|\d{1,9}[.)])(?:[ \t]|$))/.test(line);
}

/** Su primera línea con texto lleva sangría como para seguir en la lista de encima. */
function isIndented(text: string): boolean {
  const at = text.search(/[^ \t\r\n]/);
  if (at < 0) return false;
  const line = Math.max(text.lastIndexOf("\n", at), text.lastIndexOf("\r", at)) + 1;
  const indent = text.slice(line, at);
  return indent.length >= 2 || indent.includes("\t");
}

/** Cierra una lista sin que se vea. */
const LIST_END = "<!-- -->";

/** El final de lo escrito, que basta para saber cómo separar lo siguiente. */
const TAIL = 64;

interface Piece {
  text: string;
  isAdded: boolean;
}

function join(pieces: readonly Piece[], eol: string): string {
  const out: string[] = [];
  let tail = "";
  let hasContent = false;
  let wasAdded = false;
  let endsInList = false;
  const write = (text: string) => {
    out.push(text);
    tail = (tail + text.slice(-TAIL)).slice(-TAIL);
    hasContent ||= text !== "" && text !== BOM;
  };
  for (const { text, isAdded } of pieces) {
    // Sin separarlo, lo escrito a mano pasaría a ser parte de la lista añadida.
    if (!isAdded && endsInList && isIndented(text)) write(`${eol}${eol}${LIST_END}`);
    endsInList = isAdded && isInList(text);
    // Una línea en blanco a cada lado de lo añadido, y lo que sigue empieza en su propia línea:
    // detrás de unos espacios quedaría sangrado.
    while (
      (isAdded || wasAdded) &&
      hasContent &&
      (trailingBreaks(tail) < 2 || !/[\r\n]$/.test(tail))
    ) {
      write(eol);
    }
    write(text);
    wasAdded = isAdded;
  }
  if (wasAdded) write(eol);
  return out.join("");
}

/** El primero que use el README; si no tiene ninguno, `\n`. */
function lineBreakOf(entries: readonly ReadmeMergeEntry[]): string {
  for (const { existing } of entries) {
    const found = existing && /\r\n?|\n/.exec(existing.markdown);
    if (found) return found[0];
  }
  return "\n";
}

export function renderMerge(
  entries: readonly ReadmeMergeEntry[],
  choices?: ReadonlyMap<string, ReadmeChoice>,
): string {
  const eol = lineBreakOf(entries);
  const pieces: Piece[] = [];
  for (const entry of entries) {
    const { existing, generated } = entry;
    const choice = choices?.get(entry.id) ?? entry.choice;
    const text =
      generated && choice !== "existing"
        ? trimBlankLines(generated.markdown).replaceAll("\n", eol)
        : "";
    const added = text === "" ? null : { text, isAdded: true };
    const kept = existing && { text: existing.markdown, isAdded: false };
    if (!added) {
      if (kept) pieces.push(kept);
    } else if (!kept) {
      pieces.push(added);
    } else if (choice === "generated") {
      // La marca de orden es del archivo, no del trozo que se cambia.
      const mark = kept.text.startsWith(BOM) ? BOM : "";
      pieces.push({ text: mark + text, isAdded: true });
    } else if (scanMarkdown(kept.text).isOpen) {
      // Debajo quedaría dentro de lo que no se ha cerrado.
      pieces.push(added, kept);
    } else {
      pieces.push(kept, added);
    }
  }
  return join(pieces, eol);
}
