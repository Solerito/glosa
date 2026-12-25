// Lo que se quita del texto que caduca las explicaciones: los docstrings (R16).
import { hashPieces } from "../shared/hash";
import { firstIndex, type Range } from "../shared/source";
import type { Draft } from "./context";

/** `cuts`, ordenados por `start` y sin solaparse. */
export function hashTexts(
  source: string,
  cuts: readonly Range[],
  drafts: readonly Draft[],
): (draft: Draft) => string {
  return hashPieces(drafts, (start, end) => {
    let text = "";
    let from = start;
    for (let at = firstIndex(cuts, (cut) => cut.end > start); at < cuts.length; at += 1) {
      const cut = cuts[at] as Range;
      if (cut.start >= end) break;
      text += source.slice(from, Math.max(cut.start, from));
      from = Math.min(Math.max(cut.end, from), end);
    }
    return text + source.slice(from, end);
  });
}
