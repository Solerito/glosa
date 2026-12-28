// De qué está hecho el proyecto por dentro: variables, Docker, endpoints y carpetas.
import { ENV_EXAMPLE_FILES, isExampleEndpoint } from "../../model/conventions";
import type { Endpoint, ProjectModel, SourceRef } from "../../model/project";
import { codeSpan, table } from "../markdown";
import { CERTAINTY } from "../texts";
import { unreadSources } from "../unread";
import { cell, Draft, enumerate, lookedIn } from "./draft";
import {
  folderHeading,
  groupByFolder,
  type Item,
  itemsOf,
  lookedInOf,
  namedFolder,
  type Placed,
  pathsOf,
  placeByFolder,
} from "./folders";
import { searched } from "./searched";
import { README_TEXTS as TEXTS } from "./texts";

export function environment(model: ProjectModel): Draft {
  const { facts } = model;
  const draft = new Draft();
  const items = itemsOf(facts.environment);
  if (items.length === 0) {
    draft.ask(TEXTS.noVariables, ...searched(model, lookedInOf(facts.environment)));
    return draft;
  }
  const rows = draft.cap(items).map(({ value: { name, hasExample }, sources, conflict }) => {
    draft.datum(name, sources, conflict);
    const paths = pathsOf(sources);
    if (!hasExample) {
      return [codeSpan(name, true), `${TEXTS.noExample} (${TEXTS.askedBy} ${cell(paths)})`];
    }
    for (const path of paths.slice(0, 3)) {
      draft.datum(
        path,
        sources.filter((source) => source.path === path),
      );
    }
    return [codeSpan(name, true), cell(paths)];
  });
  draft.add(table([TEXTS.variable, TEXTS.example], rows));
  const without = items.filter(({ value }) => !value.hasExample).length;
  if (without > 0) draft.ask(TEXTS.withoutExample(without), ...searched(model, ENV_EXAMPLE_FILES));
  return draft;
}

/** Sin opciones, `docker compose up` lee el primero de estos que haya (R9)… */
const COMPOSE_FILES = ["compose.yaml", "compose.yml", "docker-compose.yaml", "docker-compose.yml"];
/** …y, con él, sus ajustes. */
const OVERRIDE_FILES = [
  "compose.override.yaml",
  "compose.override.yml",
  "docker-compose.override.yaml",
  "docker-compose.override.yml",
];

const nameOf = ({ path }: SourceRef) => path.slice(path.lastIndexOf("/") + 1);

type Docker = { kind: "service" | "dockerfile"; name: string; onDemand?: true };

/** `asked`: dónde se dice que solo arranca si se pide. */
type Service = Placed<Docker> & { asked: readonly SourceRef[] };

/**
 * Un servicio dicho de dos maneras, con perfil y sin él, es una fila. Se junta antes del tope: si
 * no, podría caber solo la declaración sin perfil.
 */
function byService(placed: readonly Placed<Docker>[]): Service[] {
  type Found = { folder: string; value: Docker; conflict: boolean } & {
    [list in "sources" | "all" | "asked"]: SourceRef[];
  };
  const found = new Map<string, Found>();
  for (const { folder, sources, item } of placed) {
    const key = JSON.stringify([folder, item.value.name]);
    let same = found.get(key);
    if (!same) {
      same = { folder, value: item.value, conflict: false, sources: [], all: [], asked: [] };
      found.set(key, same);
    }
    same.conflict ||= item.conflict;
    for (const source of sources) same.sources.push(source);
    for (const source of item.sources) same.all.push(source);
    if (item.value.onDemand) for (const source of sources) same.asked.push(source);
  }
  return [...found.values()].map(({ folder, sources, value, all, conflict, asked }) => ({
    folder,
    sources,
    item: { value, sources: all, conflict },
    asked,
  }));
}

/**
 * Los de una carpeta, separados según `up` los levante, los levante solo si se piden o no los vea.
 * Un perfil o unas copias a cero solo cuentan si están en un archivo que lee.
 */
function split(placed: readonly Service[]) {
  const names = new Set(placed.flatMap(({ sources }) => sources.map(nameOf)));
  const main = COMPOSE_FILES.find((name) => names.has(name));
  const read = new Set(main === undefined ? [] : [main, ...OVERRIDE_FILES]);
  const isRead = (source: SourceRef) => read.has(nameOf(source));
  const lifted: Service[] = [];
  const onDemand: Service[] = [];
  const rest: Service[] = [];
  for (const one of placed) {
    if (!one.sources.some(isRead)) rest.push(one);
    else if (one.asked.some(isRead)) onDemand.push(one);
    else lifted.push(one);
  }
  return { lifted, onDemand, rest };
}

function services(draft: Draft, placed: readonly Service[]): void {
  const groups = groupByFolder(placed);
  const lost: string[] = [];
  const lostFiles: string[] = [];
  const write = (own: readonly Service[]) => {
    const rows = own.map(({ item, sources }) => {
      draft.datum(item.value.name, item.sources, item.conflict);
      return [codeSpan(item.value.name, true), cell(pathsOf(sources))];
    });
    draft.add(table([TEXTS.service, TEXTS.file], rows));
  };
  for (const [folder, own] of groups) {
    folderHeading(draft, folder, groups);
    const { lifted, onDemand, rest } = split(own);
    if (lifted.length === 0 && onDemand.length === 0) {
      lost.push(folder);
      for (const { sources } of own) lostFiles.push(...pathsOf(sources));
      write(rest);
      continue;
    }
    // Sin ninguno que arranque solo, la orden no levantaría nada.
    if (lifted.length > 0) {
      draft.add("```sh\ndocker compose up\n```");
      write(lifted);
    }
    if (onDemand.length > 0) {
      draft.add(`**${TEXTS.onDemand}**`);
      write(onDemand);
    }
    if (rest.length === 0) continue;
    draft.add(`**${TEXTS.notLifted}**`);
    write(rest);
  }
  if (lost.length === 0) return;
  const [before, after] = TEXTS.noCompose;
  const names = enumerate(lost.map(namedFolder));
  draft.ask(before, ...names, after, ...lookedIn(lostFiles));
}

function dockerfiles(draft: Draft, items: readonly Item<Docker>[]): void {
  if (items.length === 0) return;
  const lines = items.map(({ value, sources, conflict }) => {
    draft.datum(value.name, sources, conflict);
    return `- ${codeSpan(value.name)}`;
  });
  draft.add(`**${TEXTS.dockerfiles}**`, lines.join("\n"));
}

export function docker(model: ProjectModel): Draft {
  const { facts } = model;
  const draft = new Draft();
  const items = itemsOf(facts.docker);
  if (items.length === 0) draft.ask(TEXTS.noDocker, ...searched(model, lookedInOf(facts.docker)));
  const declared = placeByFolder(items.filter(({ value }) => value.kind === "service"));
  const placed = byService(declared);
  const files = items.filter(({ value }) => value.kind === "dockerfile");
  // Cada lista con su tope (R12).
  const shown = draft.cap(placed);
  const shownFiles = draft.cap(files);
  // Detrás de un `###`, los Dockerfiles parecerían de esa carpeta.
  const hasHeadings = shown.some(({ folder }) => folder !== "");
  if (hasHeadings) dockerfiles(draft, shownFiles);
  services(draft, shown);
  if (!hasHeadings) dockerfiles(draft, shownFiles);
  return draft;
}

export function endpoints(model: ProjectModel): Draft {
  const draft = new Draft();
  const groups = new Map<string, Endpoint[]>();
  const discarded = new Set<string>();
  for (const endpoint of model.endpoints) {
    const key = JSON.stringify([endpoint.method, endpoint.path, endpoint.confidence]);
    const group = groups.get(key);
    // Los de ejemplos y datos de prueba no son del proyecto (R10).
    if (isExampleEndpoint(endpoint.at.path)) discarded.add(key);
    else if (group) group.push(endpoint);
    else groups.set(key, [endpoint]);
  }
  // Los que no salen: uno declarado además en otro sitio sí sale.
  const hidden = [...discarded].filter((key) => !groups.has(key)).length;
  if (hidden > 0) draft.notes.push(TEXTS.hiddenEndpoints(hidden));
  const { count, isAll } = unreadSources(model);
  if (isAll) draft.ask(TEXTS.noEndpointsRead);
  else if (groups.size === 0 && hidden === 0) {
    draft.ask(count > 0 ? `${TEXTS.noEndpoints} ${TEXTS.unread(count)}` : TEXTS.noEndpoints);
  } else {
    if (groups.size === 0) draft.ask(TEXTS.onlyHiddenEndpoints);
    if (count > 0) draft.notes.push(TEXTS.mayMissEndpoints(count));
  }
  const rows = draft.cap([...groups.values()]).map((group) => {
    const { method, path, confidence } = group[0] as Endpoint;
    const sources = group.map(({ at }) => at);
    draft.datum(method, sources);
    draft.datum(path, sources);
    const files = pathsOf(sources);
    for (const file of files.slice(0, 3)) {
      draft.datum(
        file,
        sources.filter((source) => source.path === file),
      );
    }
    const certainty = confidence === "exact" ? "" : ` (${CERTAINTY[confidence]})`;
    return [method, `${codeSpan(path, true)}${certainty}`, cell(files)];
  });
  if (rows.length > 0) draft.add(table([TEXTS.method, TEXTS.path, TEXTS.file], rows));
  return draft;
}

export function structure(model: ProjectModel): Draft {
  const { facts } = model;
  const draft = new Draft();
  const items = itemsOf(facts.structure);
  if (items.length === 0)
    draft.ask(TEXTS.noStructure, ...searched(model, lookedInOf(facts.structure)));
  const lines = draft.cap(items).map(({ value: { path, fileCount }, sources, conflict }) => {
    draft.datum(path, sources, conflict);
    draft.datum(String(fileCount), sources, conflict);
    return `- ${codeSpan(path)}: ${TEXTS.files(fileCount)}`;
  });
  if (lines.length > 0) draft.add(lines.join("\n"));
  return draft;
}
