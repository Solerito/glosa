// De qué está hecho el proyecto por dentro: variables, Docker, endpoints y carpetas.
import { composeRead, ENV_EXAMPLE_FILES, isExampleEndpoint } from "../../model/conventions";
import type { Endpoint, ProjectModel, SourceRef } from "../../model/project";
import { codeSpan, table } from "../markdown";
import { CERTAINTY } from "../texts";
import { unreadSources } from "../unread";
import { cell, codes, Draft, enumerate, lookedIn } from "./draft";
import {
  folderHeading,
  folderOf,
  groupByFolder,
  type Item,
  itemsOf,
  lookedInOf,
  namedFolder,
  type Placed,
  pathsOf,
  placeByFolder,
} from "./folders";
import { presentFiles, searched } from "./searched";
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
  if (without > 0) {
    // Solo los que han dado algún ejemplo; sin ninguno, dónde se buscan.
    const gave = pathsOf(
      items.filter(({ value }) => value.hasExample).flatMap((one) => one.sources),
    );
    const where =
      gave.length > 0 ? { lookedIn: gave } : { lookedIn: ENV_EXAMPLE_FILES, sought: true as const };
    draft.ask(TEXTS.withoutExample(without), ...searched(model, where, ENV_EXAMPLE_FILES));
  }
  return draft;
}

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
 * Cuáles arrancan solo si se piden ya viene dicho en los hechos.
 */
function split(folder: string, placed: readonly Service[], present: ReadonlySet<string>) {
  const names = new Set(placed.flatMap(({ sources }) => sources.map(nameOf)));
  const inFolder = (name: string) => (folder === "" ? name : `${folder}/${name}`);
  const read = new Set(composeRead((name) => names.has(name) || present.has(inFolder(name))));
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

/** Los archivos de Compose con un `include`, que no se sigue. */
const withInclude = ({ diagnostics }: ProjectModel): SourceRef[] =>
  diagnostics.flatMap(({ code, params, at }) =>
    code === "limit-reached" && params.limit === "compose-include" && at?.span
      ? [{ path: at.path, span: at.span }]
      : [],
  );

/** Las carpetas en las que `up` lee un archivo con `include`: allí no se sabe qué más levanta. */
function unknownFolders(included: readonly SourceRef[], present: ReadonlySet<string>): Set<string> {
  const found = new Set<string>();
  for (const { path } of included) {
    const folder = folderOf(path);
    const inFolder = (name: string) => (folder === "" ? name : `${folder}/${name}`);
    if (
      composeRead((name) => present.has(inFolder(name))).some((name) => inFolder(name) === path)
    ) {
      found.add(folder);
    }
  }
  return found;
}

/**
 * `all`: todos, que son los que deciden si hay orden. `shown`: los que caben, que son las filas.
 */
function services(
  draft: Draft,
  all: readonly Service[],
  shown: readonly Service[],
  present: ReadonlySet<string>,
  unknown: ReadonlySet<string>,
): void {
  const groups = groupByFolder(shown);
  const whole = groupByFolder(all);
  const fits = new Set(shown);
  const lost: string[] = [];
  const lostFiles: string[] = [];
  const write = (own: readonly Service[], title?: string) => {
    const rows = own
      .filter((one) => fits.has(one))
      .map(({ item, sources }) => {
        draft.datum(item.value.name, item.sources, item.conflict);
        return [codeSpan(item.value.name, true), cell(pathsOf(sources))];
      });
    if (rows.length === 0) return;
    if (title) draft.add(`**${title}**`);
    draft.add(table([TEXTS.service, TEXTS.file], rows));
  };
  for (const [folder, own] of groups) {
    folderHeading(draft, folder, groups);
    const { lifted, onDemand, rest } = split(folder, whole.get(folder) ?? [], present);
    const isUnknown = unknown.has(folder);
    if (lifted.length === 0 && onDemand.length === 0) {
      // Lo puede traer el `include`: no se dice que la orden no lo encuentre.
      if (isUnknown) {
        write(rest);
        continue;
      }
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
    write(onDemand, TEXTS.onDemand);
    write(rest, isUnknown ? TEXTS.otherFiles : TEXTS.notLifted);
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
  const present = presentFiles(model);
  const included = withInclude(model);
  services(draft, placed, shown, present, unknownFolders(included, present));
  if (!hasHeadings) dockerfiles(draft, shownFiles);
  if (included.length > 0) {
    for (const source of included) draft.datum(source.path, [source]);
    const [before, after] = TEXTS.includeNotFollowed;
    draft.ask(before, ...codes(pathsOf(included)), after);
  }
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
