// Una sección mientras se escribe: sus bloques, sus datos con origen, lo que falta y lo que no cabe.
import type { SourceRef } from "../../model/project";
import { codeSpan, inline } from "../markdown";
import { README_TEXTS as TEXTS } from "./texts";
import type { ReadmeSection, ReadmeSectionId } from "./types";

/** Elementos que enseña una lista (R12). */
export const CAP = 50;
/** Nombres o archivos que se citan dentro de una frase. */
export const NAMED = 5;

/** Un trozo de una frase: texto de una línea o algo que va en código. */
export type Part = string | { code: string };

export const code = (text: string): Part => ({ code: text });

const written = (part: Part): string =>
  typeof part === "string" ? inline(part) : codeSpan(part.code);

export const markdownOf = (parts: readonly Part[]): string => parts.map(written).join("");

const plainOf = (parts: readonly Part[]): string =>
  parts.map((part) => (typeof part === "string" ? part : part.code)).join("");

/** «i» sola o seguida de consonante, con o sin «h»; no «hie», «hia» ni «io». */
const SOUNDS_I = /^h?(?:í|i(?![aeoáéó]))/i;

/** La conjunción que va delante de `next`, tal como se lee. */
export const and = (next: string): string => (SOUNDS_I.test(next) ? TEXTS.andBeforeI : TEXTS.and);

/** `a, b y c`; de los que no caben, cuántos son. */
export function enumerate(items: readonly Part[][], limit = NAMED): Part[] {
  const shown = items.slice(0, limit);
  if (items.length > limit) shown.push([TEXTS.more(items.length - limit)]);
  return shown.flatMap((item, at) => {
    if (at === 0) return item;
    return [at === shown.length - 1 ? ` ${and(plainOf(item))} ` : ", ", ...item];
  });
}

export const codes = (values: readonly string[], limit = NAMED): Part[] =>
  enumerate(
    values.map((value) => [code(value)]),
    limit,
  );

/** Unos archivos dentro de una celda, donde una `|` partiría la fila. */
export const cell = (paths: readonly string[]): string =>
  markdownOf(codes(paths, 3)).replaceAll("|", "\\|");

/** «Se ha mirado en …», con cada archivo una vez. */
export function lookedIn(paths: readonly string[]): Part[] {
  const where = paths.length > 0 ? codes([...new Set(paths)]) : [TEXTS.anywhere];
  return [` ${TEXTS.lookedIn} `, ...where, "."];
}

export class Draft {
  readonly blocks: string[] = [];
  omitted = 0;
  /** Lo que se cuenta después de la lista y de lo que no cabe en ella. */
  readonly notes: string[] = [];
  private readonly asked: Part[][] = [];
  private readonly data = new Map<
    string,
    { text: string; sources: Map<string, SourceRef>; conflict: boolean }
  >();

  add(...blocks: string[]): void {
    this.blocks.push(...blocks);
  }

  /** Un dato del proyecto que se ve en el Markdown, con el texto de los hechos. */
  datum(text: string, sources: readonly SourceRef[], conflict = false): void {
    const key = JSON.stringify([text, conflict]);
    let found = this.data.get(key);
    if (!found) {
      found = { text, sources: new Map(), conflict };
      this.data.set(key, found);
    }
    for (const source of sources) {
      const at = `${source.span.startOffset} ${source.span.endOffset} ${source.path}`;
      if (!found.sources.has(at)) found.sources.set(at, source);
    }
  }

  /** Un pendiente (R5). */
  ask(...parts: Part[]): void {
    this.asked.push(parts);
  }

  /** Los primeros que caben; el resto se cuenta. */
  cap<T>(items: readonly T[]): T[] {
    this.omitted += Math.max(items.length - CAP, 0);
    return items.slice(0, CAP);
  }

  section(id: ReadmeSectionId, title: string, heading: string, always: boolean): ReadmeSection {
    const data = [...this.data.values()].map(({ text, sources, conflict }) => ({
      text,
      sources: [...sources.values()],
      conflict,
    }));
    const blocks = [heading, ...this.blocks];
    if (this.omitted > 0) blocks.push(TEXTS.omitted(this.omitted));
    blocks.push(...this.notes);
    for (const parts of this.asked) {
      blocks.push(`> **${TEXTS.pending}:** ${markdownOf(parts)}`);
    }
    const missingSomething = this.asked.length > 0 ? "pending" : "ready";
    return {
      id,
      title,
      markdown: blocks.join("\n\n"),
      state: data.length === 0 ? "empty" : missingSomething,
      included: always || data.length > 0,
      data,
      pending: this.asked.map(plainOf),
      omitted: this.omitted,
    };
  }
}
