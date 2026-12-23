// Patrones con un `*`, como los de `paths` y los de `exports`. Gana el más concreto.
import type { ProjectConfig } from "./project-config";

interface Pattern<T> {
  prefix: string;
  suffix: string;
  value: T;
}

export interface Match<T> {
  value: T;
  /** Lo que ocupa el sitio del `*`. `null` si el patrón no lleva. */
  star: string | null;
  /** Lo escrito delante y detrás del `*`. */
  prefix: string;
  suffix: string;
}

export class Patterns<T> {
  private readonly exact = new Map<string, T>();
  private readonly wild: Pattern<T>[] = [];

  constructor(entries: Iterable<readonly [string, T]>) {
    for (const [key, value] of entries) {
      const star = key.indexOf("*");
      if (star < 0) this.exact.set(key, value);
      else this.wild.push({ prefix: key.slice(0, star), suffix: key.slice(star + 1), value });
    }
    this.wild.sort(
      (a, b) => b.prefix.length - a.prefix.length || b.suffix.length - a.suffix.length,
    );
  }

  /** Los que cumple `text`, del más concreto al más general. */
  *match(text: string, config: ProjectConfig): Generator<Match<T>> {
    const exact = this.exact.get(text);
    if (exact !== undefined) yield { value: exact, star: null, prefix: text, suffix: "" };
    for (const { prefix, suffix, value } of this.wild) {
      if (!config.spend(1)) return;
      if (text.length < prefix.length + suffix.length) continue;
      if (!text.startsWith(prefix) || !text.endsWith(suffix)) continue;
      const star = text.slice(prefix.length, text.length - suffix.length);
      yield { value, star, prefix, suffix };
    }
  }
}
