/** Lo elegido al unir, y a qué entrada pertenece. Sin React y sin motor. */
import type { ReadmeChoice, ReadmeMergeEntry } from "@glosa/engine";
import type { SavedChoice } from "../draft";

/** FNV-1a con la longitud: basta para saber si un trozo es el mismo. */
export function fingerprint(text: string): string {
  let hash = 0x811c9dc5;
  for (let at = 0; at < text.length; at += 1) {
    hash = Math.imul(hash ^ text.charCodeAt(at), 0x01000193);
  }
  return `${text.length}:${(hash >>> 0).toString(16)}`;
}

export const ownOf = ({ existing }: ReadmeMergeEntry) =>
  existing ? fingerprint(existing.markdown) : null;

/**
 * Las elecciones que siguen encajando, por entrada. Una vale si su sección está y el texto tuyo con
 * el que iba es el mismo: nunca pasa a otra.
 */
export function fitChoices(
  entries: readonly ReadmeMergeEntry[],
  saved: readonly SavedChoice[],
): { byEntry: Map<string, ReadmeChoice>; fitting: SavedChoice[] } {
  const bySection = new Map(saved.map((choice) => [choice.section, choice]));
  const byEntry = new Map<string, ReadmeChoice>();
  const fitting: SavedChoice[] = [];
  for (const entry of entries) {
    const choice = entry.generated && bySection.get(entry.generated.id);
    if (!choice || choice.own !== ownOf(entry)) continue;
    byEntry.set(entry.id, choice.value);
    fitting.push(choice);
  }
  return { byEntry, fitting };
}
