// Lo que se ejecuta: instalación, scripts y pruebas, cada uno en su carpeta (R7 y R8).
import { isInExampleFolder, NODE_MANAGERS } from "../../model/conventions";
import type { ProjectModel, SourceRef } from "../../model/project";
import { codeSpan, fenced, flat, inline, table } from "../markdown";
import { cell, codes, Draft, enumerate, lookedIn, markdownOf, NAMED } from "./draft";
import {
  folderDatum,
  folderHeading,
  folderOf,
  groupByFolder,
  itemsOf,
  lookedInOf,
  namedFolder,
  type Placed,
  pathsOf,
  placeByFolder,
} from "./folders";
import { isThere, searched } from "./searched";
import { README_TEXTS as TEXTS } from "./texts";

/**
 * Las carpetas con scripts sin gestor de Node, ni en ellas ni por encima. Que haya otros comandos no
 * las cubre: un `pip install` no instala lo de un `package.json`.
 */
function askUnmanaged(draft: Draft, { facts }: ProjectModel, managerOf: ManagerOf): void {
  const scripts = itemsOf(facts.scripts).flatMap(({ sources }) => sources);
  const files = pathsOf(scripts).filter((path) => managerOf(folderOf(path)) === null);
  if (files.length === 0) return;
  const folders = [...new Set(files.map(folderOf))];
  // Solo las que se nombran: mirarlas todas sería cuadrático.
  for (const folder of folders.slice(0, NAMED)) folderDatum(draft, folder, scripts);
  const [before, after] = TEXTS.noManagerIn;
  draft.ask(before, ...enumerate(folders.map(namedFolder)), after, ...lookedIn(files));
}

export function install(model: ProjectModel, managerOf: ManagerOf): Draft {
  const { facts } = model;
  const draft = new Draft();
  const items = itemsOf(facts.install);
  if (items.length === 0) draft.ask(TEXTS.noInstall, ...searched(model, lookedInOf(facts.install)));
  const groups = groupByFolder(draft.cap(placeByFolder(items)));
  for (const [folder, placed] of groups) {
    folderHeading(draft, folder, groups);
    for (const { item } of placed) draft.datum(item.value, item.sources, item.conflict);
    const [only] = placed;
    if (placed.length === 1 && only && !only.item.conflict) {
      draft.add(fenced(only.item.value, "sh"));
      continue;
    }
    // Seguidos en un bloque parecería que hay que ejecutarlos todos.
    const lines = placed.map(({ item, sources }) => {
      const where = markdownOf(codes(pathsOf(sources), 3));
      return `- ${codeSpan(item.value)} (${TEXTS.accordingTo} ${where})`;
    });
    draft.add(lines.join("\n"));
  }
  const clashing = items.filter(({ conflict }) => conflict);
  if (clashing.length > 0) {
    const files = pathsOf(clashing.flatMap(({ sources }) => sources));
    draft.ask(TEXTS.installConflict, ...lookedIn(files));
  }
  const several = [...groups].filter(
    ([, placed]) => placed.length > 1 && placed.every(({ item }) => !item.conflict),
  );
  if (several.length > 0) {
    const files = pathsOf(several.flatMap(([, placed]) => placed.flatMap((one) => one.sources)));
    const [before, after] = TEXTS.severalInstalls;
    const names = enumerate(several.map(([folder]) => namedFolder(folder)));
    draft.ask(before, ...names, after, ...lookedIn(files));
  }
  // Sin ningún comando ya se ha dicho arriba.
  if (items.length > 0) askUnmanaged(draft, model, managerOf);
  return draft;
}

/** `name` es `null` si hay varios; sin ninguno, no hay gestor (R8). */
export type ManagerOf = (folder: string) => { name: string | null; sources: SourceRef[] } | null;

/** El gestor de Node de cada carpeta: el suyo o el de la más cercana por encima. */
export function nodeManagers({ facts }: ProjectModel): ManagerOf {
  const folders = new Map<string, Map<string, SourceRef[]>>();
  for (const { value, sources } of itemsOf(facts.packageManager)) {
    if (!NODE_MANAGERS.includes(value.name)) continue;
    for (const source of sources) {
      const folder = folderOf(source.path);
      let names = folders.get(folder);
      if (!names) {
        names = new Map();
        folders.set(folder, names);
      }
      const known = names.get(value.name);
      if (known) known.push(source);
      else names.set(value.name, [source]);
    }
  }
  return (from) => {
    for (let folder = from; ; folder = folderOf(folder)) {
      const names = folders.get(folder);
      if (names) {
        const [first] = names;
        if (names.size === 1 && first) return { name: first[0], sources: first[1] };
        return { name: null, sources: [...names.values()].flat() };
      }
      if (folder === "") return null;
    }
  };
}

/** Lo que se puede escribir tras `npm run` sin que la terminal entienda otra cosa. */
const SAFE_SCRIPT = /^[\p{L}\p{N}_][\p{L}\p{N}_.:/@-]{0,199}$/u;

/** El comando entero, o `null` si solo se puede dar el nombre. */
function runs(draft: Draft, script: string, manager: ReturnType<ManagerOf>): string | null {
  if (!manager || manager.name === null || !SAFE_SCRIPT.test(script)) return null;
  draft.datum(manager.name, manager.sources);
  return `${manager.name} run ${script}`;
}

const isPyproject = ({ path }: SourceRef) =>
  path.slice(path.lastIndexOf("/") + 1).toLowerCase() === "pyproject.toml";

const pdmRuns = (script: string): string | null =>
  SAFE_SCRIPT.test(script) ? `pdm run ${script}` : null;

export function usage(model: ProjectModel, managerOf: ManagerOf): Draft {
  const { facts } = model;
  const draft = new Draft();
  const items = itemsOf(facts.scripts);
  if (items.length === 0) {
    // Sin ningún manifiesto, `lookedIn` solo trae los nombres que se buscaban.
    const looked = lookedInOf(facts.scripts);
    if (isThere(model, looked.lookedIn)) draft.ask(TEXTS.noScripts, ...searched(model, looked));
    else draft.ask(TEXTS.noScriptsManifest);
  }

  // Las carpetas con más de un gestor, y dónde se han visto. Que falte lo dice `install`.
  const many: string[] = [];
  const seen: SourceRef[] = [];
  const groups = groupByFolder(draft.cap(placeByFolder(items)));
  for (const [folder, placed] of groups) {
    const manager = managerOf(folder);
    if (manager && manager.name === null) {
      many.push(folder);
      seen.push(...manager.sources);
    }
    const rows = placed.map(({ item, sources }) => {
      const { name, command } = item.value;
      draft.datum(name, item.sources, item.conflict);
      draft.datum(command, item.sources, item.conflict);
      const origin = item.conflict ? ` (${TEXTS.accordingTo} ${cell(pathsOf(sources))})` : "";
      return [
        codeSpan(runs(draft, name, manager) ?? name, true),
        `${codeSpan(command, true)}${origin}`,
      ];
    });
    const header = manager?.name ? TEXTS.command : TEXTS.script;
    folderHeading(draft, folder, groups);
    draft.add(table([header, TEXTS.runs], rows));
  }

  if (many.length > 0) {
    const [before, after] = TEXTS.scriptsWithManagers;
    const names = enumerate(many.map(namedFolder));
    draft.ask(before, ...names, after, ...lookedIn(pathsOf(seen)));
  }
  const clashing = items.filter(({ conflict }) => conflict);
  if (clashing.length > 0) {
    const files = pathsOf(clashing.flatMap(({ sources }) => sources));
    draft.ask(TEXTS.scriptConflict, ...lookedIn(files));
  }
  return draft;
}

/** Un texto entre comillas, con o sin cerrar, o un carácter escapado. Nunca retrocede. */
const QUOTED = /\\[\s\S]|"(?:[^"\\]|\\[\s\S])*(?:"|$)|'[^']*(?:'|$)/g;

/** `test` o `test:unit`, salvo el que pone npm, que solo dice que no hay. */
const isTestScript = ({ name, command }: { name: string; command: string }) =>
  (name === "test" || name.startsWith("test:")) &&
  // Lo que va entre comillas no parte la orden.
  command
    .replace(QUOTED, "q")
    .split(/&&|\|\||;/)
    .some((part) => !/^\s*(?:echo\b|exit\b|true\s*$|:\s*$|$)/.test(part));

/** Saltado por esto, no es del proyecto: su nombre no cuenta. */
const NOT_OURS: ReadonlySet<string> = new Set([
  ...["gitignore", "user-excluded", "unsafe-path", "dependency", "generated"],
]);

/**
 * Sin framework reconocido puede haber pruebas igual (`node --test`, `unittest`): las delata un
 * script o un archivo de código con nombre de prueba, como el `tests.py` de Django, se haya podido
 * leer o no.
 */
function hasTestsInSight({ files, facts }: ProjectModel): boolean {
  if (itemsOf(facts.scripts).some(({ value }) => isTestScript(value))) return true;
  return files.some(({ path, role, isTest, status }) => {
    if (role !== "source" || isInExampleFolder(path)) return false;
    if (status.kind === "skipped" && NOT_OURS.has(status.reason)) return false;
    return isTest || /^tests\.[^.]+$/.test(path.slice(path.lastIndexOf("/") + 1));
  });
}

export function tests(model: ProjectModel, managerOf: ManagerOf): Draft {
  const { facts } = model;
  const draft = new Draft();
  const items = itemsOf(facts.tests);
  if (items.length === 0) {
    if (hasTestsInSight(model)) draft.ask(TEXTS.unknownTests);
    else draft.ask(TEXTS.noTests, ...searched(model, lookedInOf(facts.tests)));
  }

  const unknown: Placed<{ framework: string; script: string | null }>[] = [];
  const groups = groupByFolder(draft.cap(placeByFolder(items)));
  for (const [folder, placed] of groups) {
    const manager = managerOf(folder);
    const rows = placed.map((one) => {
      const { framework, script } = one.item.value;
      draft.datum(framework, one.item.sources, one.item.conflict);
      let how = TEXTS.unknown;
      if (script === null) unknown.push(one);
      else {
        draft.datum(script, one.item.sources, one.item.conflict);
        // Los de un `pyproject.toml` son de PDM: el gestor de Node de encima no los lanza.
        const command = one.sources.every(isPyproject)
          ? pdmRuns(script)
          : runs(draft, script, manager);
        how =
          command === null
            ? `${TEXTS.scriptNamed} ${codeSpan(script, true)}`
            : codeSpan(command, true);
      }
      return [inline(flat(framework), { table: true }), how];
    });
    folderHeading(draft, folder, groups);
    draft.add(table([TEXTS.framework, TEXTS.howToRun], rows));
  }

  if (unknown.length > 0) {
    const frameworks = [...new Set(unknown.map(({ item }) => item.value.framework))];
    const files = pathsOf(unknown.flatMap(({ sources }) => sources));
    const names = enumerate(frameworks.map((framework) => [flat(framework)]));
    const [before, after] = TEXTS.testsWithoutCommand;
    draft.ask(before, ...names, after, ...lookedIn(files));
  }
  return draft;
}
