// A dónde lleva cada enlace entre las páginas del zip (R19 de la 1.6).
import type { FilePath, SymbolId } from "../../model/project";
import { codeSpan, encodePath } from "../markdown";
import type { ReferenceLink } from "../reference/build";

export interface Target {
  file: string;
  /** `null`: la página entera. */
  anchor: string | null;
  /** El título de un símbolo, si su nombre no basta. */
  title?: string;
}

export interface Targets {
  modules: ReadonlyMap<FilePath, Target>;
  /** Los que tienen título: un miembro privado no está. */
  symbols: ReadonlyMap<SymbolId, Target>;
}

export function href(from: string, { file, anchor }: Target): string {
  const hash = anchor === null ? "" : `#${anchor}`;
  if (from === file && hash !== "") return hash;
  const here = from.split("/").slice(0, -1);
  const there = file.split("/");
  let common = 0;
  while (common < here.length && common < there.length - 1 && here[common] === there[common]) {
    common += 1;
  }
  const up = "../".repeat(here.length - common);
  return up + encodePath(there.slice(common).join("/")) + hash;
}

/** El texto en código y, si hay a dónde ir, enlazado. */
export function linked(
  text: string,
  from: string,
  target: Target | undefined,
  table = false,
): string {
  const span = codeSpan(text, table);
  return target ? `[${span}](${href(from, target)})` : span;
}

export function referenceLink(link: ReferenceLink, from: string, targets: Targets): string {
  if (link.kind === "module") return linked(link.path, from, targets.modules.get(link.path));
  if (link.kind === "symbol") return linked(link.name, from, targets.symbols.get(link.id));
  const { name, packageName } = link;
  return packageName === null || packageName === name
    ? codeSpan(name)
    : `${codeSpan(name)} (${codeSpan(packageName)})`;
}
