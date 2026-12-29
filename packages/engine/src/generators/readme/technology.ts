// Tecnologías y requisitos: listas de nombres con sus versiones (R11).
import type { ProjectModel } from "../../model/project";
import { codeSpan, flat, paragraph } from "../markdown";
import { codes, Draft, enumerate, lookedIn, markdownOf, NAMED, type Part } from "./draft";
import {
  folderDatum,
  foldersOf,
  type Item,
  inFolders,
  itemsOf,
  lookedInOf,
  pathsOf,
} from "./folders";
import { searched } from "./searched";
import { REQUIREMENT_NAMES, README_TEXTS as TEXTS } from "./texts";

interface Named {
  name: string;
  version: string | null;
}

/** De cada nombre, sus elementos, en orden de aparición. */
function byName<T>(items: readonly Item<T>[], name: (value: T) => string): Item<T>[][] {
  const groups = new Map<string, Item<T>[]>();
  for (const item of items) {
    const group = groups.get(name(item.value));
    if (group) group.push(item);
    else groups.set(name(item.value), [item]);
  }
  return [...groups.values()];
}

/** Junta lo que el modelo separa porque solo choca en alguna carpeta: aquí va en una línea. */
function byValue<T>(items: readonly Item<T>[]): Item<T>[] {
  const found = new Map<string, Item<T>>();
  for (const item of items) {
    const key = JSON.stringify(item.value);
    const same = found.get(key);
    if (!same) found.set(key, item);
    else {
      const sources = [...same.sources, ...item.sources];
      found.set(key, { value: item.value, sources, conflict: same.conflict || item.conflict });
    }
  }
  return [...found.values()];
}

/**
 * Una línea por nombre. Si chocan, cada versión con su archivo (R6); si no, con su carpeta cuando
 * hay varias, o siempre que `placed` y no sea solo la raíz.
 */
function versionList<T>(
  draft: Draft,
  items: readonly Item<T>[],
  read: (value: T) => Named,
  placed: boolean,
  display: (name: string) => string = paragraph,
): string {
  const lines = byName(byValue(items), (value) => read(value).name).map((group) => {
    const isConflict = group.some(({ conflict }) => conflict);
    const name = read((group[0] as Item<T>).value).name;
    const versions = group.map(({ value, sources, conflict }) => {
      const { version } = read(value);
      draft.datum(name, sources, conflict);
      if (version !== null) draft.datum(version, sources, conflict);
      const folders = foldersOf(sources);
      const isElsewhere = group.length > 1 || (placed && folders.some((folder) => folder !== ""));
      let label: Part[] = [];
      if (isConflict) label = [`(${TEXTS.accordingTo} `, ...codes(pathsOf(sources), 3), ")"];
      else if (isElsewhere) {
        label = ["(", ...inFolders(folders), ")"];
        // Solo las que se nombran: mirarlas todas sería cuadrático.
        for (const folder of folders.slice(0, NAMED)) folderDatum(draft, folder, sources);
      }
      return [version === null ? "" : codeSpan(version), markdownOf(label)]
        .filter(Boolean)
        .join(" ");
    });
    return `- ${[display(name), versions.filter(Boolean).join(", ")].filter(Boolean).join(" ")}`;
  });
  return lines.join("\n");
}

/** Los nombres que chocan y los archivos donde se ha visto, en un pendiente. */
function askConflicts<T>(
  draft: Draft,
  items: readonly Item<T>[],
  read: (value: T) => Named,
  write: (names: Part[], where: Part[]) => Part[],
): void {
  const chosen = items.filter(({ conflict }) => conflict);
  if (chosen.length === 0) return;
  const groups = byName(chosen, (value) => read(value).name);
  for (const group of groups.slice(0, 5)) {
    for (const { value, sources } of group.slice(0, 5)) {
      draft.datum(read(value).name, sources, true);
    }
  }
  const names = enumerate(
    groups.map((group) => {
      const { name } = read((group[0] as Item<T>).value);
      return [REQUIREMENT_NAMES.get(name) ?? flat(name)];
    }),
  );
  const where = lookedIn(pathsOf(chosen.flatMap(({ sources }) => sources)));
  draft.ask(...write(names, where));
}

const KINDS = ["language", "framework", "tool"] as const;

export function stack(model: ProjectModel): Draft {
  const { facts } = model;
  const draft = new Draft();
  const items = itemsOf(facts.stack);
  if (items.length === 0) draft.ask(TEXTS.noStack, ...searched(model, lookedInOf(facts.stack)));
  const shown = draft.cap(items);
  for (const kind of KINDS) {
    const own = shown.filter(({ value }) => value.kind === kind);
    if (own.length === 0) continue;
    draft.add(
      `**${TEXTS.kinds[kind]}**`,
      versionList(draft, own, (value) => value, false),
    );
  }
  const [before, after] = TEXTS.stackConflict;
  askConflicts(
    draft,
    items,
    (value) => value,
    (names, where) => [before, ...names, after, ...where],
  );
  return draft;
}

const requirement = ({ name, range }: { name: string; range: string }): Named => ({
  name,
  version: range,
});

const requirementName = (name: string) => REQUIREMENT_NAMES.get(name) ?? paragraph(name);

export function requirements(model: ProjectModel): Draft {
  const { facts } = model;
  const draft = new Draft();
  const versions = itemsOf(facts.requirements);
  const managers = itemsOf(facts.packageManager);

  if (versions.length > 0) {
    const shown = draft.cap(versions);
    const list = versionList(draft, shown, requirement, true, requirementName);
    draft.add(`**${TEXTS.versions}**`, list);
  } else {
    draft.ask(TEXTS.noRequirements, ...searched(model, lookedInOf(facts.requirements)));
  }
  if (managers.length > 0) {
    const list = versionList(draft, draft.cap(managers), (value) => value, true);
    draft.add(`**${TEXTS.packageManager}**`, list);
  }

  const [before, after] = TEXTS.requirementConflict;
  askConflicts(draft, versions, requirement, (names, where) => [before, ...names, after, ...where]);
  askConflicts(
    draft,
    managers,
    (value) => value,
    (_, where) => [TEXTS.managerConflict, ...where],
  );
  return draft;
}
