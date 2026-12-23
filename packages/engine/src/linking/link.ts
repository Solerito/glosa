// Une lo que cada archivo ha dado por separado (R17 a R29 de la 1.4). No conoce ningún lenguaje: a
// qué archivo apunta un import se lo pregunta al adaptador.

import type {
  ExtractedEndpoint,
  FileExtraction,
  LanguageAdapter,
  RawReference,
} from "../adapters/types";
import type {
  Confidence,
  Diagnostic,
  ExportEntry,
  FilePath,
  ModuleNode,
  Relation,
  RelationTarget,
  Span,
  SymbolId,
} from "../model/project";
import { Names } from "./names";
import { type Outcome, References } from "./references";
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
  adapters: readonly Pick<LanguageAdapter, "id" | "resolveImport">[];
  /** Todas las rutas del inventario, también las que no se analizan. */
  files: readonly FilePath[];
  /** El texto de manifiestos y configuración, por ruta. */
  configs: ReadonlyMap<FilePath, string>;
}

export interface LinkResult {
  /** Con las reexportaciones enlazadas. */
  modules: ModuleNode[];
  relations: Relation[];
  /** Con `handlerId`. Los montajes los aplica la 1.5. */
  endpoints: ExtractedEndpoint[];
  /** Solo los del enlazado. */
  diagnostics: Diagnostic[];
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
  private readonly relations = new Relations(this.steps);
  private readonly unresolved: Diagnostic[] = [];
  /** Hay más sin encontrar de los que caben. */
  private hasMoreUnresolved = false;
  private readonly inherited = new Map<RawReference, Outcome | null>();

  constructor({ extractions, adapters, files, configs }: LinkInput) {
    this.tables = new Tables(extractions, adapters, files, configs, this.steps);
    this.names = new Names(this.tables, this.steps);
    this.references = new References(this.tables, this.names, this.steps);
  }

  run(): LinkResult {
    const { tables, steps, relations, references } = this;
    // Los imports van primero: si se agota algún tope, son lo que más falta hace.
    for (const table of tables.modules) {
      relations.startModule();
      this.linkImports(table);
    }
    // La herencia de todos va antes que las llamadas de cualquiera.
    for (const table of tables.modules) {
      for (const reference of table.extraction.references) {
        if (reference.kind !== "extends" && reference.kind !== "implements") continue;
        if (!steps.spend()) break;
        this.inherited.set(reference, references.inheritance(table, reference));
      }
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
    const endpoints = tables.modules.flatMap((table) =>
      table.extraction.endpoints.map((endpoint) => this.linkEndpoint(table, endpoint)),
    );

    const diagnostics = this.unresolved;
    if (this.hasMoreUnresolved) diagnostics.push(limitReached({ limit: "unresolved-imports" }));
    if (references.crowded > 0) {
      diagnostics.push(limitReached({ limit: "call-targets", count: references.crowded }));
    }
    if (relations.full) diagnostics.push(limitReached({ limit: "relations" }));
    if (steps.exhausted || tables.cutShort) diagnostics.push(limitReached({ limit: "link-steps" }));
    return { modules, relations: relations.items, endpoints, diagnostics };
  }

  private linkImports(table: ModuleTable): void {
    const { path, id: from, extraction } = table;
    const seen = new Set<string>();
    for (const { specifier, span } of extraction.imports) {
      if (this.steps.exhausted) return;
      if (seen.has(specifier)) continue;
      seen.add(specifier);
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
        targets = [{ kind: "external", name: packageName ?? specifier, packageName }];
      } else {
        targets = this.tables.analyzed(resolution).map(({ id }) => ({ kind: "module", id }));
      }
      if (targets.length === 0) continue;
      const confidence = targets.length === 1 ? "exact" : "ambiguous";
      this.relations.add({ kind: "imports", from, targets, confidence }, path, span);
    }
  }

  private linkReferences(table: ModuleTable): void {
    for (const reference of table.extraction.references) {
      if (this.relations.full || !this.steps.spend()) return;
      const { kind, from, span } = reference;
      const isInheritance = kind === "extends" || kind === "implements";
      const found = isInheritance
        ? this.inherited.get(reference)
        : this.references.call(table, reference);
      // Agotado a medias, podría faltar un destino y parecer segura.
      if (found && !this.steps.exhausted) {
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

  private linkEndpoint(table: ModuleTable, endpoint: ExtractedEndpoint): ExtractedEndpoint {
    const { handler, at } = endpoint;
    if (!handler) return endpoint;
    const from = this.innermost(table, at.span) ?? table.id;
    // Un nombre que se parece no basta (R25): como si fuera el de un tipo integrado.
    const reference = { kind: "calls", from, ...handler, builtinName: true } as const;
    const found = this.references.call(table, reference);
    const target = found?.targets[0];
    if (found?.confidence !== "exact" || target?.kind !== "symbol") return endpoint;
    if (this.steps.exhausted) return endpoint;
    return { ...endpoint, handlerId: target.id };
  }

  /** El símbolo más interno que contiene la posición: los padres van antes que sus hijos. */
  private innermost(table: ModuleTable, { startOffset }: Span): SymbolId | null {
    const { symbols } = table.extraction;
    if (!this.steps.spend(symbols.length)) return null;
    let found: SymbolId | null = null;
    for (const { id, span } of symbols) {
      if (span.startOffset <= startOffset && startOffset < span.endOffset) found = id;
    }
    return found;
  }
}

/** No modifica lo que recibe. */
export function linkProject(input: LinkInput): LinkResult {
  return new Linker(input).run();
}
