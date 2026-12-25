// Lo que se quita del texto que caduca las explicaciones: los `/** */`.
import { hashPieces } from "../shared/hash";
import { stripDocs } from "../shared/strip";
import type { Comment } from "./comments";
import type { Draft } from "./context";

export function hashTexts(
  source: string,
  comments: readonly Comment[],
  drafts: readonly Draft[],
): (draft: Draft) => string {
  const docs = comments.filter((comment) => comment.doc);
  return hashPieces(drafts, stripDocs(source, docs));
}
