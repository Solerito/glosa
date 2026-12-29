// Une lo que cada archivo ha dado por separado (R17 a R29 de la 1.4). No conoce ningún lenguaje: a
// qué archivo apunta un import se lo pregunta al adaptador.

import type {
  FileExtraction,
  HasHeirs,
  HasParts,
  HasUnits,
  LanguageAdapter,
  RawReference,
} from "../adapters/types";
import type {
  Confidence,
  Diagnostic,
  Endpoint,
  ExportEntry,
  FilePath,
  ModuleNode,
  Relation,
  RelationTarget,
  Span,
} from "../model/project";
import { Names } from "./names";
import { completeParts, type Revised } from "./parts";
import { type Outcome, References } from "./references";
import { Routes } from "./routes";
import { type Heritage, Scoped } from "./scoped";
import { Steps } from "./steps";
import { type ModuleTable, Tables } from "./tables";

const MAX_RELATIONS = 300_000;
/** Los avisos de imports sin encontrar. */
const MAX_UNRESOLVED = 10_000;
/** De menos a más seguro. */
const CONFIDENCE: readonly Confidence[] = ["ambiguous", "inferred", "exact"];
/** De un texto del código que se repite en el resultado. */
const MAX_TEXT = 200;
/** Lo que cuesta cada destino de más: sin esto, miles de relaciones con miles de destinos caben. */
const TARGET_COST = 50;
const FREE_TARGETS = 10;

export interface LinkInput {
  extractions: readonly FileExtraction[];
  adapters: readonly (Pick<LanguageAdapter, "id" | "resolveImport"> &
    HasUnits &
    HasParts &
    HasHeirs)[];
  /** Todas las rutas del inventario, también las que no se analizan. */
  files: readonly FilePath[];
  /** El texto de manifiestos y configuración, por ruta. */
  configs: ReadonlyMap<FilePath, string>;
}

export interface LinkResult {
  /** Con las reexportaciones enlazadas. */
  modules: ModuleNode[];
  relations: Relation[];
  /** Con los prefijos de sus montajes y `handlerId`. */
  endpoints: Endpoint[];
  /** Los del enlazado, y que faltan rutas aunque sea por el tope de un archivo. */
  diagnostics: Diagnostic[];
  /** Los símbolos cuya visibilidad o si se exportan ha cambiado al juntar las partes de su tipo. */
  revised?: Revised[];
}

/** Los primeros 200 caracteres, sin partir un emoji. */
function cut(text: string): string {
  if (text.length <= MAX_TEXT) return text;
  const last = text.charCodeAt(MAX_TEXT - 1);
  return text.slice(0, last >= 0xd800 && last <= 0xdbff ? MAX_TEXT - 1 : MAX_TEXT);
}

const limitReached = (params: Diagnostic["params"]): Diagnostic => ({
  severity: "warning",
  code: "limit-reached",
  params,
  at: null,
});

class Relations {
  readonly items: Relation[] = [];
  full = false;
  private readonly steps: Steps;
  /** Las del módulo que se está mirando: el origen de cada una es suyo. */
  private seen = new Map<string, Relation>();

  constructor(steps: Steps) {
    this.steps = steps;
  }

  startModule(): void {
    this.seen = new Map();
  }

  add(relation: Omit<Relation, "at">, path: FilePath, span: Span): void {
    const targets = relation.targets.map(
      (target): RelationTarget =>
        target.kind === "external" ? { ...target, name: cut(target.name) } : target,
    );
    const extra = Math.max(targets.length - FREE_TARGETS, 0) * TARGET_COST;
    if (this.full || !this.steps.spend(extra)) return;
    const key = JSON.stringify([relation.kind, relation.from, targets]);
    const same = this.seen.get(key);
    if (same) {
      const isSafer = CONFIDENCE.indexOf(relation.confidence) > CONFIDENCE.indexOf(same.confidence);
      if (isSafer) same.confidence = relation.confidence;
      return;
    }
    if (this.items.length >= MAX_RELATIONS) {
      this.full = true;
      return;
    }
    const added: Relation = { ...relation, targets, at: { path, span } };
    this.seen.set(key, added);
    this.items.push(added);
  }
}

class Linker {
  private readonly steps = new Steps();
  private readonly tables: Tables;
  private readonly names: Names;
  private readonly references: References;
  private readonly scoped: Scoped;
  private readonly relations = new Relations(this.steps);
  /** El tipo de herencia que resulta ser, cuando no es el que se escribió. */
  private readonly kinds = new Map<RawReference, "extends" | "implements">();
  private readonly unresolved: Diagnostic[] = [];
  /** Hay más sin encontrar de los que caben. */
  private hasMoreUnresolved = false;
  private readonly inherited = new Map<RawReference, Outcome | null>();
  private readonly revised: Revised[];

  constructor({ extractions, adapters, files, configs }: LinkInput) {
    const tables = new Tables(extractions, adapters, files, configs, this.steps);
    // Juntas ya las partes, se vuelven a preparar con la visibilidad que les toca.
    const parts = completeParts(tables, adapters);
    this.revised = parts?.revised ?? [];
    this.tables = parts
      ? new Tables(parts.extractions, adapters, files, configs, this.steps)
      : tables;
    this.names = new Names(this.tables, this.steps);
    this.references = new References(this.tables, this.names, this.steps);
    this.scoped = new Scoped(this.tables, this.names, this.references, this.steps);
  }

  run(): LinkResult {
    const { tables, steps, relations, references } = this;
    // Los imports van primero: si se agota algún tope, son lo que más falta hace.
    for (const table of tables.modules) {
      relations.startModule();
      this.linkImports(table);
    }
    // La herencia de todos va antes que las llamadas de cualquiera.
    const scopedHeritage: Heritage[] = [];
    for (const table of tables.modules) {
      for (const reference of table.extraction.references) {
        if (reference.kind !== "extends" && reference.kind !== "implements") continue;
        if (!steps.spend()) break;
        if (table.extraction.scoped) scopedHeritage.push({ table, reference });
        else this.inherited.set(reference, references.inheritance(table, reference));
      }
    }
    this.scoped.inheritAll(scopedHeritage, ({ reference }, found) => {
      this.inherited.set(reference, found?.outcome ?? null);
      if (found) this.kinds.set(reference, found.kind);
    });
    this.scoped.isReady = true;
    for (const table of tables.modules) {
      relations.startModule();
      this.linkTypes(table);
    }
    const modules = tables.modules.map((table) => ({
      ...table.extraction.module,
      exports: table.extraction.module.exports.map((entry) => this.linkExport(table, entry)),
    }));
    for (const table of tables.modules) {
      relations.startModule();
      this.linkReferences(table);
    }
    // Los últimos: buscar en qué símbolo está cada uno puede gastar lo que quede.
    const routes = new Routes(tables, this.names, references, steps, this.scoped);
    const endpoints = routes.link();

    const diagnostics = this.unresolved;
    if (this.hasMoreUnresolved) diagnostics.push(limitReached({ limit: "unresolved-imports" }));
    if (references.crowded > 0) {
      diagnostics.push(limitReached({ limit: "call-targets", count: references.crowded }));
    }
    if (relations.full) diagnostics.push(limitReached({ limit: "relations" }));
    if (routes.truncated) diagnostics.push(limitReached({ limit: "endpoints" }));
    if (routes.unread) diagnostics.push(limitReached({ limit: "unread-routes" }));
    if (steps.exhausted || tables.cutShort) diagnostics.push(limitReached({ limit: "link-steps" }));
    const { revised } = this;
    const changes = revised.length > 0 && { revised };
    return { modules, relations: relations.items, endpoints, diagnostics, ...changes };
  }

  private linkImports(table: ModuleTable): void {
    const seen = new Set<string>();
    for (const { specifier: written, names, span } of table.extraction.imports) {
      // Un nombre que es un submódulo lleva a él, y no a quien lo contiene.
      const targets = names.some(({ submodule }) => submodule !== undefined)
        ? names.map((name) => this.tables.targetOf(table, { specifier: written, ...name }))
        : [written];
      for (const specifier of targets) {
        if (this.steps.exhausted) return;
        if (seen.has(specifier)) continue;
        seen.add(specifier);
        this.linkImport(table, specifier, span);
      }
    }
  }

  private linkImport(table: ModuleTable, specifier: string, span: Span): void {
    const { path, id: from } = table;
    if (table.extraction.scoped && this.scoped.isOwnName(table, specifier)) return;
    const resolution = this.tables.resolve(table, specifier);
    let targets: RelationTarget[] = [];
    if (resolution?.kind === "unresolved") {
      if (this.unresolved.length >= MAX_UNRESOLVED) this.hasMoreUnresolved = true;
      else {
        this.unresolved.push({
          severity: "warning",
          code: "unresolved-import",
          params: { specifier: cut(specifier) },
          at: { path, span },
        });
      }
    } else if (resolution?.kind === "external") {
      const { packageName } = resolution;
      const name = packageName ?? resolution.name ?? specifier;
      targets = [{ kind: "external", name, packageName }];
    } else {
      targets = this.tables.analyzed(resolution).map(({ id }) => ({ kind: "module", id }));
    }
    if (targets.length === 0) return;
    const confidence = targets.length === 1 ? "exact" : "ambiguous";
    this.relations.add({ kind: "imports", from, targets, confidence }, path, span);
  }

  /** Las relaciones que salen de nombrar un tipo, sin import que lo diga. */
  private linkTypes(table: ModuleTable): void {
    const uses = table.extraction.scoped?.types;
    if (!uses) return;
    for (const { modules, doubtful, at } of this.scoped.imports(table)) {
      if (this.relations.full) return;
      const targets = modules.map((id) => ({ kind: "module" as const, id }));
      let confidence: Confidence = doubtful ? "inferred" : "exact";
      if (targets.length > 1) confidence = "ambiguous";
      const span = (uses[at] as (typeof uses)[number]).span;
      const relation = { kind: "imports" as const, from: table.id, targets, confidence };
      this.relations.add(relation, table.path, span);
    }
  }

  private linkReferences(table: ModuleTable): void {
    for (const reference of table.extraction.references) {
      if (this.relations.full || !this.steps.spend()) return;
      const { from, span } = reference;
      let { kind } = reference;
      const isInheritance = kind === "extends" || kind === "implements";
      kind = this.kinds.get(reference) ?? kind;
      let found = isInheritance ? this.inherited.get(reference) : null;
      if (!isInheritance) {
        found = table.extraction.scoped
          ? this.scoped.call(table, reference)
          : this.references.call(table, reference);
        if (found && found.confidence !== "exact") found = this.references.callable(from, found);
      }
      // Agotado a medias, podría faltar un destino y parecer segura.
      if (found && !this.steps.exhausted) {
        const mayConstruct = reference.kind === "calls" && table.extraction.open?.mayConstruct;
        if (mayConstruct && this.references.areClasses(found)) kind = "instantiates";
        this.relations.add({ kind, from, ...found }, table.path, span);
      }
    }
  }

  private linkExport(table: ModuleTable, entry: ExportEntry): ExportEntry {
    if (entry.symbolId !== null || entry.from === null || entry.name === "*") return entry;
    const [found, other] = this.names.exportsOf(table, entry.name);
    if (found?.kind !== "group" || other || this.steps.exhausted) return entry;
    const { names } = this;
    const symbol = names.pick(found.group, "call") ?? names.pick(found.group, "type");
    return { ...entry, symbolId: (symbol ?? found.group.symbols[0])?.id ?? null };
  }
}

/** No modifica lo que recibe. */
export function linkProject(input: LinkInput): LinkResult {
  return new Linker(input).run();
}
