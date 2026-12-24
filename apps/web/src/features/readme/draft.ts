/** El borrador del README: lo que se guarda y las cuentas sobre él. Sin React y sin motor. */
import type { ReadmeChoice, ReadmeSection, ReadmeSectionId, ReadmeTemplate } from "@glosa/engine";
import { readmeTexts } from "../../texts/es-readme";

/** `merge`: unido con el README que ya había; `new`: solo lo de Glosa. */
export type ReadmeMode = "merge" | "new";

/** Lo elegido en una sección al unir. */
export interface SavedChoice {
  section: ReadmeSectionId;
  /** La huella de tu trozo cuando se eligió; `null`, solo era de Glosa. */
  own: string | null;
  value: ReadmeChoice;
}

export interface ReadmeDraft {
  version: 2;
  template: ReadmeTemplate;
  /** Las que entran, en su orden. */
  sections: ReadmeSectionId[];
  /** Solo las editadas. */
  texts: Partial<Record<ReadmeSectionId, string>>;
  mode: ReadmeMode;
  choices: SavedChoice[];
}

export const TEMPLATES: readonly ReadmeTemplate[] = ["essential", "complete", "portfolio"];
/** Más no se guarda: sigue en memoria. */
export const MAX_DRAFT_CHARS = 1_000_000;

/** Las secciones de una plantilla: todas, en su orden, con `included`. */
export type Build = (template: ReadmeTemplate) => readonly ReadmeSection[];

export const defaultDraft = (build: Build, template: ReadmeTemplate): ReadmeDraft => ({
  version: 2,
  template,
  sections: build(template)
    .filter(({ included }) => included)
    .map(({ id }) => id),
  texts: {},
  mode: "merge",
  choices: [],
});

const CHOICES: readonly ReadmeChoice[] = ["existing", "generated", "both"];

function parseChoices(value: unknown, isId: (id: unknown) => boolean): SavedChoice[] | null {
  if (!Array.isArray(value)) return null;
  const choices: SavedChoice[] = [];
  for (const item of value) {
    const { section, own, value: chosen } = (item ?? {}) as Record<string, unknown>;
    if (!isId(section) || !CHOICES.includes(chosen as ReadmeChoice)) return null;
    if (own !== null && typeof own !== "string") return null;
    choices.push({ section: section as ReadmeSectionId, own, value: chosen as ReadmeChoice });
  }
  return new Set(choices.map(({ section }) => section)).size === choices.length ? choices : null;
}

/** `null`: dañado o de otra versión. Uno de la versión 1 se convierte. */
export function parseDraft(value: unknown, known: readonly ReadmeSectionId[]): ReadmeDraft | null {
  if (typeof value !== "object" || value === null) return null;
  const { version, template, sections, texts } = value as Record<string, unknown>;
  const isId = (id: unknown): id is ReadmeSectionId => known.includes(id as ReadmeSectionId);
  if ((version !== 1 && version !== 2) || !TEMPLATES.includes(template as ReadmeTemplate))
    return null;
  if (!Array.isArray(sections) || !sections.every(isId)) return null;
  if (new Set(sections).size !== sections.length) return null;
  if (typeof texts !== "object" || texts === null || Array.isArray(texts)) return null;
  const entries = Object.entries(texts);
  if (!entries.every(([id, text]) => isId(id) && typeof text === "string")) return null;
  const read =
    version === 1
      ? { mode: "merge" as const, choices: [] }
      : {
          mode: (value as { mode?: unknown }).mode,
          choices: parseChoices((value as { choices?: unknown }).choices, isId),
        };
  if ((read.mode !== "merge" && read.mode !== "new") || !read.choices) return null;
  return {
    version: 2,
    template: template as ReadmeTemplate,
    sections: [...sections],
    texts: Object.fromEntries(entries) as ReadmeDraft["texts"],
    mode: read.mode,
    choices: read.choices,
  };
}

export const draftSize = ({ texts }: ReadmeDraft) =>
  Object.values(texts).reduce((total, text) => total + text.length, 0);

/** Un sitio arriba o abajo. En el borde, la misma lista. */
export function move(
  ids: readonly ReadmeSectionId[],
  id: ReadmeSectionId,
  by: -1 | 1,
): ReadmeSectionId[] {
  const from = ids.indexOf(id);
  const to = from + by;
  const next = [...ids];
  if (from < 0 || to < 0 || to >= ids.length) return next;
  next[from] = next[to] as ReadmeSectionId;
  next[to] = id;
  return next;
}

/** En su sitio de la plantilla: delante de la primera que en ella va detrás. */
export function insert(
  ids: readonly ReadmeSectionId[],
  id: ReadmeSectionId,
  order: readonly ReadmeSectionId[],
): ReadmeSectionId[] {
  if (ids.includes(id)) return [...ids];
  const rank = order.indexOf(id);
  const found = ids.findIndex((other) => order.indexOf(other) > rank);
  const at = found < 0 ? ids.length : found;
  return [...ids.slice(0, at), id, ...ids.slice(at)];
}

/** Las que entran, en su orden, cada una con su Markdown: el editado o el generado. */
export function chosen(
  draft: ReadmeDraft,
  build: Build,
): { section: ReadmeSection; markdown: string; edited: boolean }[] {
  const all = new Map(build(draft.template).map((section) => [section.id, section]));
  return draft.sections.flatMap((id) => {
    const section = all.get(id);
    if (!section) return [];
    const own = draft.texts[id];
    return { section, markdown: own ?? section.markdown, edited: own !== undefined };
  });
}

export function countPending(readme: string): number {
  let count = 0;
  for (const line of readme.split("\n")) {
    if (line.startsWith(readmeTexts.pendingMark)) count += 1;
  }
  return count;
}
