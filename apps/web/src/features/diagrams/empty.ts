/**
 * Lo que se dice cuando un diagrama sale vacío o sin líneas y, si es por un filtro, cómo quitarlo.
 * Cada frase afirma solo lo que se ha mirado: con una carpeta o sin las pruebas, lo dice.
 */
import type { DiagramGraph, ProjectModel, SymbolNode } from "@glosa/engine";
import { unreadFiles, unreadText } from "../../project/summary";
import { diagramTexts as texts } from "../../texts/es-diagrams";
import { limitTexts, someUnread } from "../../texts/es-project";
import { overloadKey } from "./functions";
import type { Params } from "./params";
import type { Choices } from "./session";

export type Action = { label: string } & (
  | { params: Partial<Params> }
  | { choices: Partial<Choices> }
);

export interface Empty {
  text: string;
  /** Lo que no se ha mirado. */
  note?: string;
  actions: Action[];
}

const CLASSES = new Set(["class", "interface", "struct", "record", "enum"]);

const removeFolder = (): Action => ({ label: texts.removeFolder, params: { folder: null } });
const includeTests = (): Action => ({ label: texts.includeTests, choices: { tests: true } });

const testPaths = (model: ProjectModel) =>
  new Set(model.files.filter(({ isTest }) => isTest).map(({ path }) => path));

const insideOf = (folder: string | null) => {
  const prefix = folder === null ? "" : `${folder}/`;
  return (path: string) => path.startsWith(prefix);
};

/** Las tablas no salen del código; lo demás, con archivos sin leer, lo dice. */
function withUnread(model: ProjectModel, kind: Params["kind"], said: Empty): Empty {
  const failed = unreadFiles(model);
  if (kind === "entities" || failed === 0 || unreadText(model)) return said;
  return { ...said, note: [said.note, someUnread(failed)].filter(Boolean).join(" ") };
}

/** El diagrama no tiene ninguna caja. */
export function emptyOf(model: ProjectModel, params: Params, chosen: Choices): Empty {
  return withUnread(model, params.kind, emptyWhy(model, params, chosen));
}

function emptyWhy(model: ProjectModel, params: Params, chosen: Choices): Empty {
  const { kind, folder } = params;
  const isInside = insideOf(folder);
  const inFolder = folder !== null;
  const andFolder = inFolder ? [removeFolder()] : [];
  const nothingHere: Empty = inFolder
    ? { text: texts.emptyFolder, actions: andFolder }
    : { text: texts.nothing, actions: [] };
  /** Todo lo que habría está en archivos de prueba. */
  const onlyTests = (text: string): Empty => ({ text, actions: [includeTests(), ...andFolder] });

  // Las tablas salen de Prisma y SQL; lo demás, del código: si no se ha leído, no se afirma nada.
  const unread = kind === "entities" ? null : unreadText(model);
  if (unread) {
    // Sin código leído, los módulos que haya son de pruebas.
    const tests = !chosen.tests && model.modules.length > 0 ? [includeTests()] : [];
    return { text: unread, actions: [...tests, ...andFolder] };
  }

  if (kind === "entities") {
    if (model.entities.length === 0) {
      const hasSchema = model.files.some(({ role }) => role === "schema");
      return { text: hasSchema ? texts.noTables : texts.noSchema, actions: [] };
    }
    const inside = model.entities.some(({ at }) => isInside(at.path));
    return inside && !chosen.tests ? onlyTests(texts.testTables(inFolder)) : nothingHere;
  }

  if (kind === "classes") {
    const classes = model.symbols.filter((symbol) => CLASSES.has(symbol.kind));
    if (classes.length === 0) return { text: texts.noClasses, actions: [] };
    const paths = new Map(model.modules.map(({ id, path }) => [id, path]));
    const inside = classes.flatMap(({ moduleId }) => {
      const path = paths.get(moduleId);
      return path !== undefined && isInside(path) ? [path] : [];
    });
    if (inside.length === 0) {
      return inFolder ? { text: texts.noClassesInFolder, actions: andFolder } : nothingHere;
    }
    const tests = testPaths(model);
    const hidden = !chosen.tests && inside.some((path) => tests.has(path));
    if (!chosen.tests && inside.every((path) => tests.has(path))) {
      return onlyTests(texts.testClasses(inFolder));
    }
    if (!chosen.related) return nothingHere;
    return {
      text: inFolder ? texts.noRelatedInFolder : texts.noRelatedClasses,
      ...(hidden && { note: texts.testsNotSeen }),
      actions: [
        { label: texts.showAllClasses, choices: { related: false } },
        ...(hidden ? [includeTests()] : []),
        ...andFolder,
      ],
    };
  }

  if (kind === "dependencies") {
    if (model.modules.length === 0) return { text: texts.empty, actions: [] };
    if (chosen.tests || !model.modules.some(({ path }) => isInside(path))) return nothingHere;
    // Sin carpeta, la frase ya dice que hace falta uno que no sea de pruebas.
    return inFolder
      ? onlyTests(texts.onlyTestsInFolder)
      : { text: texts.empty, actions: [includeTests()] };
  }

  if (kind === "architecture") {
    // Con todo a la vista saldría algo: lo que hay lo está tapando el filtro de las pruebas.
    const hidden =
      !chosen.tests && model.modules.length + model.entities.length + model.endpoints.length > 0;
    return {
      text: texts.noArchitecture,
      ...(hidden && { note: texts.testsAndExamplesNotSeen }),
      actions: hidden ? [includeTests()] : [],
    };
  }
  return nothingHere;
}

/** Los imports entre dos módulos de la carpeta que no salen por ser uno de ellos de pruebas. */
function hasTestImports(model: ProjectModel, folder: string | null): boolean {
  const isInside = insideOf(folder);
  const tests = testPaths(model);
  if (tests.size === 0) return false;
  const paths = new Map(model.modules.map(({ id, path }) => [id, path]));
  return model.relations.some(({ kind, from, targets }) => {
    const source = kind === "imports" ? paths.get(from) : undefined;
    if (source === undefined || !isInside(source)) return false;
    return targets.some((target) => {
      const path = target.kind === "module" ? paths.get(target.id) : undefined;
      return path !== undefined && isInside(path) && (tests.has(source) || tests.has(path));
    });
  });
}

/** Qué filtros tapan alguna llamada de la función, o alguna hacia ella. */
function hiddenCalls(model: ProjectModel, params: Params, chosen: Choices) {
  const found = { possible: false, tests: false, direction: false };
  const origin = model.symbols.find(({ id }) => id === params.symbol);
  if (!origin) return found;
  const key = overloadKey(origin);
  /** Sus sobrecargas son la misma caja. */
  const own = new Set<string>();
  const symbols = new Map<string, SymbolNode>();
  for (const symbol of model.symbols) {
    symbols.set(symbol.id, symbol);
    if (overloadKey(symbol) === key) own.add(symbol.id);
  }
  const paths = new Map(model.modules.map(({ id, path }) => [id, path]));
  const tests = testPaths(model);
  const isTest = (id: string) => tests.has(paths.get(symbols.get(id)?.moduleId ?? id) ?? "");
  for (const { kind, from, targets, confidence } of model.relations) {
    if (kind !== "calls" && kind !== "instantiates") continue;
    const ids = targets.flatMap((target) => (target.kind === "external" ? [] : [target.id]));
    const out = own.has(from) && ids.length > 0;
    // Instanciar la clase es llamar a su constructor.
    const into = ids.some(
      (id) => own.has(id) || (origin.kind === "constructor" && id === origin.parentId),
    );
    if (!out && !into) continue;
    if (confidence === "ambiguous" && !chosen.possible) found.possible = true;
    if (!chosen.tests && (into ? isTest(from) : ids.every(isTest))) found.tests = true;
    if (params.direction === "callers" && out && !into) found.direction = true;
    if (params.direction === "callees" && into && !out) found.direction = true;
  }
  return found;
}

/** Con cajas pero sin lo que se venía a ver; `null`: no falta nada. */
export function bareOf(
  model: ProjectModel,
  params: Params,
  chosen: Choices,
  graph: DiagramGraph,
): Empty | null {
  const said = bareWhy(model, params, chosen, graph);
  return said && withUnread(model, params.kind, said);
}

function bareWhy(
  model: ProjectModel,
  params: Params,
  chosen: Choices,
  graph: DiagramGraph,
): Empty | null {
  if (graph.nodes.length === 0 || graph.edges.length > 0 || graph.omitted.edges > 0) return null;
  const { folder, direction } = params;
  if (graph.kind === "dependencies") {
    const unread = unreadText(model);
    if (unread) {
      return { text: unread, actions: folder === null ? [] : [removeFolder()] };
    }
    const hidden = !chosen.tests && hasTestImports(model, folder);
    return {
      text: folder === null ? texts.noImports : texts.noImportsInFolder,
      ...(hidden && { note: texts.testsNotSeen }),
      actions: [...(hidden ? [includeTests()] : []), ...(folder === null ? [] : [removeFolder()])],
    };
  }
  if (graph.kind !== "calls") return null;
  const hidden = hiddenCalls(model, params, chosen);
  const actions: Action[] = [];
  if (hidden.possible) {
    actions.push({ label: texts.includePossible, choices: { possible: true } });
  }
  if (hidden.tests) actions.push(includeTests());
  if (hidden.direction) actions.push({ label: texts.bothWays, params: { direction: "both" } });
  const crowded = model.diagnostics.some(({ params }) => params.limit === "call-targets");
  const note = [texts.directOnly, crowded && limitTexts["call-targets"]].filter(Boolean).join(" ");
  return { text: texts.lonely[direction], note, actions };
}
