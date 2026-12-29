// Las carpetas de las que sale cada dato (R7 y R8).
import type { FactList, SourceRef } from "../../model/project";
import { flat } from "../markdown";
import { code, type Draft, enumerate, markdownOf, type Part } from "./draft";
import type { Searched } from "./searched";
import { README_TEXTS as TEXTS } from "./texts";

export type Item<T> = Extract<FactList<T>, { status: "found" }>["items"][number];

export const itemsOf = <T>(fact: FactList<T>): Item<T>[] =>
  fact.status === "found" ? fact.items : [];

export const lookedInOf = (fact: {
  status: string;
  lookedIn?: string[];
  sought?: true;
}): Searched => ({
  lookedIn: fact.lookedIn ?? [],
  ...(fact.sought ? { sought: fact.sought } : {}),
});

/** `""` es la raíz. */
export const folderOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf("/")));

export const foldersOf = (sources: readonly SourceRef[]): string[] => [
  ...new Set(sources.map(({ path }) => folderOf(path))),
];

export const pathsOf = (sources: readonly SourceRef[]): string[] => [
  ...new Set(sources.map(({ path }) => path)),
];

export interface Placed<T> {
  item: Item<T>;
  folder: string;
  /** Los orígenes que están en esa carpeta. */
  sources: SourceRef[];
}

/**
 * Cada elemento en cada carpeta de la que sale, con la raíz primero: el mismo comando en dos
 * carpetas son dos cosas que hacer.
 */
export function placeByFolder<T>(items: readonly Item<T>[]): Placed<T>[] {
  const folders = new Map<string, Placed<T>[]>([["", []]]);
  for (const item of items) {
    const own = new Map<string, Placed<T>>();
    for (const source of item.sources) {
      const folder = folderOf(source.path);
      let placed = own.get(folder);
      if (!placed) {
        placed = { item, folder, sources: [] };
        own.set(folder, placed);
        const there = folders.get(folder);
        if (there) there.push(placed);
        else folders.set(folder, [placed]);
      }
      placed.sources.push(source);
    }
  }
  return [...folders.values()].flat();
}

export function groupByFolder<P extends { folder: string }>(
  placed: readonly P[],
): Map<string, P[]> {
  const groups = new Map<string, P[]>();
  for (const one of placed) {
    const group = groups.get(one.folder);
    if (group) group.push(one);
    else groups.set(one.folder, [one]);
  }
  return groups;
}

/** Una carpeta hecha solo de caracteres que no se escriben dejaría el hueco vacío. */
const folderName = (folder: string): Part =>
  flat(folder) === "" ? TEXTS.unreadableFolder : code(folder);

/** El nombre de una carpeta que se ve es un dato más, de los archivos que están en ella. */
export function folderDatum(draft: Draft, folder: string, sources: readonly SourceRef[]): void {
  if (flat(folder) === "") return;
  draft.datum(
    folder,
    sources.filter(({ path }) => folderOf(path) === folder),
  );
}

/** El `###` de cada carpeta. Solo con la raíz no hace falta. */
export function folderHeading<T>(
  draft: Draft,
  folder: string,
  groups: ReadonlyMap<string, readonly Placed<T>[]>,
): void {
  if (folder !== "") {
    folderDatum(
      draft,
      folder,
      (groups.get(folder) ?? []).flatMap(({ sources }) => sources),
    );
    draft.add(`### ${TEXTS.folderHeading} ${markdownOf([folderName(folder)])}`);
  } else if (groups.size > 1) draft.add(`### ${TEXTS.rootHeading}`);
}

/** Una carpeta dentro de una frase, como «la raíz» o su nombre. */
export const namedFolder = (folder: string): Part[] =>
  folder === "" ? [TEXTS.theRoot] : [folderName(folder)];

/** «en la raíz y en `web`». */
export const inFolders = (folders: readonly string[]): Part[] =>
  enumerate(
    folders.map((folder) =>
      folder === "" ? [TEXTS.inRoot] : [`${TEXTS.in} `, folderName(folder)],
    ),
  );
