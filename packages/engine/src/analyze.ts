// De una entrada abierta a un proyecto que se puede guardar (R1 a R12 y R24 de la 1.6). Aquí se unen
// las piezas; el hash, el reloj, la señal y el analizador llegan de fuera.
import { languageAdapters, type SymbolAdapter } from "./adapters/registry";
import type { ExtractInput, FileExtraction, ProjectFiles } from "./adapters/types";
import { measureCoverage } from "./analysis/coverage";
import { extractFacts } from "./analysis/facts/facts";
import { readSchemas, type SchemaResult } from "./analysis/schemas/read";
import type { OpenedInput, ReadResult } from "./input/open";
import { type LinkResult, linkProject } from "./linking/link";
import type { InventoryFile } from "./model/input";
import type { StoredProject } from "./model/output";
import {
  type DataEntity,
  type Diagnostic,
  type FailReason,
  type FilePath,
  type FileRecord,
  type GrammarId,
  MODEL_VERSION,
  type ModuleNode,
  type ProjectModel,
  type ProjectOrigin,
  type Relation,
  type SymbolNode,
} from "./model/project";
import type { CancelSignal, CodeParser } from "./parsing/code-parser";
import { GrammarLoadError } from "./parsing/grammar-loader";
import { RuntimeCrashedError, RuntimeLoadError } from "./parsing/runtime";
import type { EngineErrorCode, EngineEvent } from "./protocol";
import { DEFAULT_MARKS, type Finding, marksFor } from "./security/finding";
import { knownFormats } from "./security/formats";
import { hideSecrets, maskHidden, redactSecrets } from "./security/redact";
import { redactDoc, redactSymbol } from "./security/symbols";

/** Los de `PLAN.md` 4.5. */
/** Los `.json` de más que se leen porque un `extends` los nombra. */
const MAX_EXTENDED = 200;
const FILE_TIME_MS = 2_000;
const TOTAL_TIME_MS = 120_000;
const LOAD_TIME_MS = 60_000;

export interface AnalyzeRequest {
  input: OpenedInput;
  overrides: { path: FilePath; include: boolean }[];
  avoid: { files: { path: FilePath; reason: FailReason }[]; grammars: GrammarId[] };
  parser: CodeParser;
  /** SHA-256 en hexadecimal. */
  hash: (bytes: Uint8Array) => Promise<string>;
  now: () => number;
  signal: CancelSignal;
  onProgress: (progress: AnalyzeProgress) => void;
  /** Por defecto, los de `PLAN.md` 4.5. */
  limits?: { fileTimeMs?: number; totalTimeMs?: number };
}

/** Lo de `EngineEvent` `progress`, sin `type` ni `jobId`. */
export type AnalyzeProgress = Omit<Extract<EngineEvent, { type: "progress" }>, "type" | "jobId">;

export type AnalyzeResult =
  | { status: "done"; project: StoredProject }
  | { status: "failed"; code: EngineErrorCode; params: Record<string, string | number> }
  | { status: "cancelled" }
  /** Como el evento `crashed`: hay que crear otro worker. */
  | { status: "crashed"; path: FilePath | null };

/** Lo que corta el análisis entero. */
type Stop = Exclude<AnalyzeResult, { status: "done" }>;

// Está en Node y en los workers, pero no en la biblioteca con la que compila el motor.
declare const TextEncoder: new () => { encode(text: string): Uint8Array };

const CANCELLED: Stop = { status: "cancelled" };

const OUT_OF_TIME: Diagnostic = {
  severity: "warning",
  code: "limit-reached",
  params: { limit: "total-time" },
  at: null,
};

const FAILURE_CODES: Record<FailReason, Diagnostic["code"]> = {
  timeout: "parse-timeout",
  crashed: "parse-crashed",
  "read-error": "read-error",
  "grammar-unavailable": "grammar-unavailable",
  "adapter-failure": "adapter-failure",
};

const fileDiagnostic = (code: Diagnostic["code"], path: FilePath): Diagnostic => ({
  severity: "warning",
  code,
  params: { path },
  at: { path, span: null },
});

/**
 * Tapa textos y cuenta, por archivo, cuántas claves había. El código llega al adaptador con las
 * claves ya escondidas: aquí se cambian por `***` y, además, se vuelve a mirar cada texto, porque
 * sin la sangría o el `*` de un comentario puede reconocerse algo más.
 */
class Redaction {
  readonly byPath = new Map<FilePath, number>();
  /** Nombres y tipos de tablas ya mirados y sin nada que tapar: se repiten miles de veces. */
  private readonly clean = new Set<string>();
  /** Los archivos cuyo adaptador pide las formas de clave de C#. */
  readonly extended = new Set<FilePath>();
  /** Los archivos que ya llevaban escritas las letras que hacen de marca, y cuáles se han usado. */
  readonly marks = new Map<FilePath, string>();

  private marked(path: FilePath | null, text: string) {
    return maskHidden(text, path === null ? undefined : this.marks.get(path));
  }

  private forms(path: FilePath | null) {
    return { extended: path !== null && this.extended.has(path) };
  }

  add(path: FilePath | null, count: number): void {
    if (path === null || count === 0) return;
    this.byPath.set(path, (this.byPath.get(path) ?? 0) + count);
  }

  text(path: FilePath | null, written: string): string {
    const hidden = this.marked(path, written);
    const { text, count } = redactSecrets(hidden.text, this.forms(path));
    this.add(path, hidden.count + count);
    return text;
  }

  /**
   * El nombre de un módulo que sale de la ruta de su archivo no es una clave, como el de una
   * migración, salvo que sea de un formato conocido (fallo 109 de la 3.9).
   */
  private moduleName(path: FilePath, name: string): string {
    if (!path.includes(name) && !path.replaceAll("/", ".").includes(name)) {
      return this.text(path, name);
    }
    const found: Finding[] = [];
    knownFormats(name, found, this.extended.has(path));
    return found.length > 0 ? this.text(path, name) : name;
  }

  /**
   * Las marcas de todos los textos de un símbolo o de un comentario. Los identificadores se quedan:
   * cambiarlos rompería las referencias, y ni se enseñan ni se exportan. Baja por la forma del
   * modelo, que tiene pocos niveles, no por los datos.
   */
  unhide<T>(path: FilePath, value: T): T {
    if (typeof value === "string") {
      const { text, count } = this.marked(path, value);
      this.add(path, count);
      return text as T;
    }
    if (Array.isArray(value)) return value.map((item) => this.unhide(path, item)) as T;
    if (typeof value !== "object" || value === null) return value;
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        IDS.has(key) ? item : this.unhide(path, item),
      ]),
    ) as T;
  }

  /** Todos los textos de unos parámetros de diagnóstico. */
  params(path: FilePath | null, params: Diagnostic["params"]): Diagnostic["params"] {
    return Object.fromEntries(
      Object.entries(params).map(([key, value]) => [
        key,
        typeof value === "string" ? this.text(path, value) : value,
      ]),
    );
  }

  symbol(path: FilePath, symbol: SymbolNode): SymbolNode {
    const { value, count } = redactSymbol(this.unhide(path, symbol), this.forms(path));
    this.add(path, count);
    return value;
  }

  /** Los nombres y tipos de una tabla: lo único que un esquema mete en el modelo. */
  entity(entity: DataEntity): DataEntity {
    const { path } = entity.at;
    const hide = (written: string): string => {
      if (this.clean.has(written)) return written;
      const text = this.text(path, written);
      if (text === written) this.clean.add(written);
      return text;
    };
    return {
      ...entity,
      name: hide(entity.name),
      fields: entity.fields.map((field) => ({
        ...field,
        name: hide(field.name),
        type: hide(field.type),
      })),
      relations: entity.relations.map((relation) => ({
        ...relation,
        toEntity: hide(relation.toEntity),
        fromFields: relation.fromFields.map(hide),
        toFields: relation.toFields.map(hide),
      })),
    };
  }

  module(module: ModuleNode): ModuleNode {
    const { path } = module;
    let { doc } = module;
    if (doc) {
      const redacted = redactDoc(this.unhide(path, doc), this.forms(path));
      doc = redacted.value;
      this.add(path, redacted.count);
    }
    return {
      ...module,
      name: this.moduleName(path, module.name),
      namespace: module.namespace === null ? null : this.text(path, module.namespace),
      doc,
      exports: module.exports.map((entry) => ({
        ...entry,
        name: this.text(path, entry.name),
        from: entry.from === null ? null : this.text(path, entry.from),
      })),
    };
  }
}

const IDS: ReadonlySet<string> = new Set(["id", "moduleId", "parentId"]);

/** Lo que el enlazador no debe ver de una prueba: sus rutas no son del proyecto. */
function withoutRoutes(extraction: FileExtraction): FileExtraction {
  const empty = { constants: [], controllers: [], actions: [], routes: [], mounts: [] };
  const scoped = extraction.scoped && {
    ...extraction.scoped,
    routes: { ...extraction.scoped.routes, ...empty },
  };
  return {
    ...extraction,
    endpoints: [],
    mounts: [],
    routers: [],
    constants: [],
    ...(scoped && { scoped }),
  };
}

function redactLinked(linked: LinkResult, redaction: Redaction): LinkResult {
  const modules = linked.modules.map((module) => redaction.module(module));
  const relations = linked.relations.map((relation): Relation => {
    if (!relation.targets.some((target) => target.kind === "external")) return relation;
    const { path } = relation.at;
    return {
      ...relation,
      targets: relation.targets.map((target) =>
        target.kind === "external"
          ? {
              kind: "external",
              name: redaction.text(path, target.name),
              packageName:
                target.packageName === null
                  ? null
                  : redactSecrets(maskHidden(target.packageName, redaction.marks.get(path)).text, {
                      extended: false,
                    }).text,
            }
          : target,
      ),
    };
  });
  const endpoints = linked.endpoints.map((endpoint) => ({
    ...endpoint,
    path: redaction.text(endpoint.at.path, endpoint.path),
    rawPath: redaction.text(endpoint.at.path, endpoint.rawPath),
  }));
  return { modules, relations, endpoints, diagnostics: linked.diagnostics };
}

/** Sin repetidos, y sin el aviso general de un tope que ya da algún archivo. */
function uniqueDiagnostics(found: readonly Diagnostic[]): Diagnostic[] {
  const perFile = new Set(
    found.flatMap(({ code, params, at }) => (code === "limit-reached" && at ? [params.limit] : [])),
  );
  const seen = new Set<string>();
  return found.filter((diagnostic) => {
    const { code, params, at } = diagnostic;
    if (code === "limit-reached" && !at && perFile.has(params.limit)) return false;
    const key = JSON.stringify([code, params, at]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function redactOrigin(origin: ProjectOrigin): ProjectOrigin {
  const clean = (text: string) => redactSecrets(text, { extended: false }).text;
  if (origin.kind === "zip") return { ...origin, fileName: clean(origin.fileName) };
  if (origin.kind === "folder") return { ...origin, folderName: clean(origin.folderName) };
  return origin;
}

interface Queued {
  file: InventoryFile;
  record: FileRecord;
}

class Analysis {
  private readonly request: AnalyzeRequest;
  private readonly encoder = new TextEncoder();
  private readonly redaction = new Redaction();
  private readonly sources: [FilePath, string][] = [];
  private readonly configs = new Map<FilePath, string>();
  private readonly schemas: [FilePath, string][] = [];
  private readonly diagnostics: Diagnostic[] = [];
  private readonly extractions: FileExtraction[] = [];
  private readonly symbols: SymbolNode[] = [];
  private readonly tests = new Set<FilePath>();
  /** Lo que hay en el proyecto: el paquete de Python lo dicen sus vecinos. */
  private readonly paths = new Set<FilePath>();
  private readonly adapters = new Map<string, SymbolAdapter>(
    languageAdapters.map((adapter) => [adapter.id, adapter]),
  );
  private readonly avoided: ReadonlyMap<FilePath, FailReason>;
  /** Las que se han intentado cargar. */
  private readonly attempted = new Set<GrammarId>();
  private readonly unavailable: Set<GrammarId>;
  private grammarCount = 0;
  private total = 0;
  /** Cuándo ha empezado. */
  private start = 0;

  constructor(request: AnalyzeRequest) {
    this.request = request;
    this.avoided = new Map(request.avoid.files.map(({ path, reason }) => [path, reason]));
    this.unavailable = new Set(request.avoid.grammars);
  }

  async run(): Promise<AnalyzeResult> {
    const { input, overrides, signal, now } = this.request;
    this.start = now();
    const selection = input.select(overrides);
    if (!selection.ok) return { status: "failed", code: selection.code, params: selection.params };
    const { inventory } = selection;
    this.diagnostics.push(...inventory.diagnostics);
    for (const { path } of inventory.files) this.paths.add(path);

    const records: FileRecord[] = [];
    const queue: Queued[] = [];
    for (const file of inventory.files) {
      const { path, size, role, language, isTest, decision } = file;
      const status: FileRecord["status"] =
        decision.kind === "skip"
          ? { kind: "skipped", reason: decision.reason }
          : { kind: "analyzed" };
      const record = { path, size, hash: null, role, language, isTest, status };
      records.push(record);
      if (isTest) this.tests.add(path);
      if (decision.kind === "include") queue.push({ file, record });
    }
    this.total = queue.length;
    this.grammarCount = this.countGrammars(queue);

    for (const [done, queued] of queue.entries()) {
      if (signal.aborted) return CANCELLED;
      if (this.isOutOfTime()) {
        for (const { record } of queue.slice(done)) {
          const reason = this.avoided.get(record.path);
          if (reason) this.fail(record, reason);
          else record.status = { kind: "skipped", reason: "limit" };
        }
        this.diagnostics.push(OUT_OF_TIME);
        break;
      }
      const stop = await this.analyzeFile(queued, done);
      if (stop) return stop;
    }
    if (signal.aborted) return CANCELLED;
    await this.readExtended(inventory.files);
    if (signal.aborted) return CANCELLED;

    this.progress("link", 0, 1);
    const linked = redactLinked(
      linkProject({
        extractions: this.extractions,
        adapters: languageAdapters,
        files: inventory.files.map(({ path }) => path),
        configs: this.configs,
      }),
      this.redaction,
    );
    if (signal.aborted) return CANCELLED;

    this.progress("generate", 0, 1);
    const project = this.assemble(inventory.name, inventory.origin, records, linked);
    if (signal.aborted) return CANCELLED;
    return { status: "done", project };
  }

  /**
   * Los `.json` de los que hereda una configuración y que no son de ningún lenguaje: se leen solo
   * para resolver imports, y en el inventario siguen fuera (R13 de la 1.4).
   */
  private async readExtended(files: readonly InventoryFile[]): Promise<void> {
    const others = new Map<string, FilePath[]>();
    for (const { path, decision } of files) {
      if (decision.kind !== "skip" || decision.reason !== "unsupported") continue;
      if (!path.toLowerCase().endsWith(".json")) continue;
      const name = path.slice(path.lastIndexOf("/") + 1);
      const same = others.get(name);
      if (same) same.push(path);
      else others.set(name, [path]);
    }
    if (others.size === 0) return;
    const pending = [...this.configs];
    let left = MAX_EXTENDED;
    for (let next = pending.pop(); next; next = pending.pop()) {
      const names = languageAdapters.flatMap((adapter) => adapter.extendedNames?.(...next) ?? []);
      for (const name of names) {
        for (const path of others.get(name) ?? []) {
          if (left === 0 || this.request.signal.aborted) return;
          left -= 1;
          const text = await this.textOf(path);
          if (text === null) continue;
          this.configs.set(path, text);
          pending.push([path, text]);
        }
        others.delete(name);
      }
    }
  }

  private async textOf(path: FilePath): Promise<string | null> {
    try {
      const result = await this.request.input.read(path);
      return result.kind === "text" ? result.text : null;
    } catch {
      return null;
    }
  }

  private progress(
    phase: AnalyzeProgress["phase"],
    done: number,
    total: number,
    path: FilePath | null = null,
    grammar: GrammarId | null = null,
  ): void {
    this.request.onProgress({ phase, done, total, path, grammar });
  }

  private countGrammars(queue: readonly Queued[]): number {
    const grammars = new Set<GrammarId>();
    for (const { file } of queue) {
      const adapter = this.adapterOf(file);
      if (!adapter || this.avoided.has(file.path)) continue;
      const grammar = adapter.grammarFor(file.path);
      if (!this.unavailable.has(grammar)) grammars.add(grammar);
    }
    return grammars.size;
  }

  private adapterOf({ role, language }: InventoryFile): SymbolAdapter | undefined {
    return role === "source" && language !== null ? this.adapters.get(language) : undefined;
  }

  private fail(record: FileRecord, reason: FailReason): void {
    record.status = { kind: "failed", reason };
    this.diagnostics.push(fileDiagnostic(FAILURE_CODES[reason], record.path));
  }

  private async analyzeFile({ file, record }: Queued, done: number): Promise<Stop | null> {
    const { input, hash, signal } = this.request;
    const { path, role } = file;
    const avoided = this.avoided.get(path);
    if (avoided) {
      this.fail(record, avoided);
      return null;
    }

    this.progress("read", done, this.total, path);
    if (signal.aborted) return CANCELLED;
    let result: ReadResult;
    try {
      result = await input.read(path);
    } catch {
      result = { kind: "failed", reason: "read-error" };
    }
    if (signal.aborted) return CANCELLED;
    if (result.kind === "stopped") return { status: "failed", code: result.code, params: {} };
    if (result.kind === "failed") {
      this.fail(record, result.reason);
      return null;
    }
    if (result.kind === "skipped") {
      record.status = { kind: "skipped", reason: result.reason };
      if (result.reason === "too-large") {
        this.diagnostics.push(fileDiagnostic("file-too-large", path));
      }
      return null;
    }

    const { text, bytes } = result;
    record.hash = await hash(bytes);
    this.sources.push([path, text]);
    if (role === "manifest" || role === "config") this.configs.set(path, text);
    if (role === "schema") this.schemas.push([path, text]);
    if (role !== "source") return null;
    const adapter = this.adapterOf(file);
    if (!adapter) {
      record.status = { kind: "skipped", reason: "unsupported" };
      return null;
    }
    return this.parse(adapter, record, text, done);
  }

  /** `null`: se puede seguir, aunque la gramática no haya cargado. */
  private async load(grammar: GrammarId): Promise<Stop | null> {
    const { parser, signal, now } = this.request;
    const done = this.attempted.size;
    this.progress("load", Math.min(done, this.grammarCount), this.grammarCount, null, grammar);
    this.attempted.add(grammar);
    try {
      // Un texto vacío carga la gramática sin contar como tiempo de ningún archivo.
      const request = { source: "", grammar, timeLimitMs: LOAD_TIME_MS, signal, now };
      const result = await parser.parse(request, () => true);
      if (result.status === "cancelled") return CANCELLED;
      if (result.status === "crashed") return { status: "crashed", path: null };
      if (result.status === "timeout") this.unavailable.add(grammar);
    } catch (error) {
      if (error instanceof RuntimeLoadError) {
        return { status: "failed", code: "runtime-unavailable", params: {} };
      }
      if (error instanceof RuntimeCrashedError) return { status: "crashed", path: null };
      this.unavailable.add(grammar);
    }
    return null;
  }

  private async parse(
    adapter: SymbolAdapter,
    record: FileRecord,
    source: string,
    done: number,
  ): Promise<Stop | null> {
    const { parser, signal, now } = this.request;
    const { path } = record;
    const extended = adapter.extendedSecrets ?? false;
    if (extended) this.redaction.extended.add(path);
    const marks = marksFor(source);
    if (marks !== DEFAULT_MARKS) this.redaction.marks.set(path, marks);
    const code = hideSecrets(source, { extended });
    const grammar = adapter.grammarFor(path);
    if (!this.unavailable.has(grammar) && !this.attempted.has(grammar)) {
      const stop = await this.load(grammar);
      if (stop) return stop;
    }
    if (this.unavailable.has(grammar)) {
      this.fail(record, "grammar-unavailable");
      return null;
    }

    this.progress("parse", done, this.total, path);
    if (signal.aborted) return CANCELLED;
    const timeLimitMs = this.request.limits?.fileTimeMs ?? FILE_TIME_MS;
    const has = (other: FilePath) => this.paths.has(other);
    let extraction: FileExtraction;
    try {
      const result = await parser.parse(
        { source: adapter.prepare?.(code) ?? code, grammar, timeLimitMs, signal, now },
        (tree): FileExtraction => {
          const input: ExtractInput & ProjectFiles = { path, source: code, tree, signal, has };
          return adapter.extract(input);
        },
      );
      if (result.status === "cancelled") return CANCELLED;
      if (result.status === "crashed") return { status: "crashed", path };
      if (result.status === "timeout") {
        this.fail(record, "timeout");
        return null;
      }
      extraction = result.value;
    } catch (error) {
      if (error instanceof RuntimeLoadError) {
        return { status: "failed", code: "runtime-unavailable", params: {} };
      }
      if (error instanceof RuntimeCrashedError) return { status: "crashed", path: null };
      if (error instanceof GrammarLoadError) {
        this.unavailable.add(grammar);
        this.fail(record, "grammar-unavailable");
      } else {
        // Sin el mensaje: podría llevar un trozo del código.
        this.fail(record, "adapter-failure");
      }
      return null;
    }
    // Cancelado a medias, `extract` deja cosas sin mirar.
    if (signal.aborted) return CANCELLED;
    await this.keep(record, extraction);
    return null;
  }

  private async keep(record: FileRecord, extracted: FileExtraction): Promise<void> {
    const { hash } = this.request;
    const isTest = this.tests.has(record.path);
    // Sus rutas se descartan: que falten algunas no es un aviso.
    const extraction = isTest
      ? {
          ...extracted,
          diagnostics: extracted.diagnostics.filter(({ params }) => params.limit !== "endpoints"),
        }
      : extracted;
    const isPartial = extraction.diagnostics.some(
      ({ code }) => code === "syntax-error" || code === "limit-reached",
    );
    if (isPartial) record.status = { kind: "partial" };
    this.diagnostics.push(...extraction.diagnostics);
    const symbols = await Promise.all(
      extraction.symbols.map(async ({ hashText, ...symbol }) => ({
        ...symbol,
        bodyHash: await hash(this.encoder.encode(hashText)),
      })),
    );
    // Uno a uno: con `push(...)` miles de símbolos no caben en la pila.
    for (const symbol of symbols) this.symbols.push(symbol);
    // Ya resumido, el texto no se guarda.
    const slim = {
      ...extraction,
      symbols: extraction.symbols.map((symbol) => ({ ...symbol, hashText: "" })),
    };
    this.extractions.push(isTest ? withoutRoutes(slim) : slim);
  }

  /** Los esquemas, con el estado de sus archivos, dentro del mismo tiempo total. */
  private readSchemaFiles(files: readonly FileRecord[]): SchemaResult {
    const { signal } = this.request;
    const schemas = readSchemas(
      this.schemas,
      files.map(({ path }) => path),
      () => signal.aborted || this.isOutOfTime(),
    );
    for (const record of files) {
      if (schemas.failed.has(record.path)) this.fail(record, "adapter-failure");
      else if (schemas.unread.has(record.path))
        record.status = { kind: "skipped", reason: "limit" };
      else if (schemas.partial.has(record.path)) record.status = { kind: "partial" };
    }
    if (schemas.unread.size > 0) this.diagnostics.push(OUT_OF_TIME);
    return schemas;
  }

  private isOutOfTime(): boolean {
    const limit = this.request.limits?.totalTimeMs ?? TOTAL_TIME_MS;
    // Negado para que un límite `NaN` corte en vez de no cortar nunca.
    return !(this.request.now() - this.start < limit);
  }

  private assemble(
    name: string,
    origin: ProjectOrigin,
    files: FileRecord[],
    linked: LinkResult,
  ): StoredProject {
    const { redaction } = this;
    const paths = new Map(linked.modules.map(({ id, path }) => [id, path]));
    // Antes de contar lo tapado, que también sale de aquí.
    const symbols = this.symbols.map((symbol) =>
      redaction.symbol(paths.get(symbol.moduleId) as FilePath, symbol),
    );
    // También antes de contar lo tapado.
    const schemas = this.readSchemaFiles(files);
    const entities = schemas.entities.map((entity) => redaction.entity(entity));
    const facts = extractFacts({
      files,
      sources: new Map(this.sources),
      redact: (path, text) => redaction.text(path, text),
    });
    const found = uniqueDiagnostics([
      ...this.diagnostics,
      ...linked.diagnostics,
      ...facts.diagnostics,
      ...schemas.diagnostics,
    ]).map((diagnostic) => ({
      ...diagnostic,
      params: redaction.params(diagnostic.at?.path ?? null, diagnostic.params),
    }));
    for (const { path } of files) {
      const count = redaction.byPath.get(path);
      if (count === undefined) continue;
      found.push({
        severity: "warning",
        code: "secret-redacted",
        params: { count },
        at: { path, span: null },
      });
    }

    const model: ProjectModel = {
      modelVersion: MODEL_VERSION,
      name: redactSecrets(name, { extended: false }).text,
      origin: redactOrigin(origin),
      files,
      modules: linked.modules,
      symbols,
      relations: linked.relations,
      endpoints: linked.endpoints,
      entities,
      facts: facts.facts,
      coverage: { documented: 0, total: 0, byModule: [], missing: [] },
      diagnostics: found,
    };
    model.coverage = measureCoverage(model);
    return { model, sources: this.sources };
  }
}

export function analyzeProject(request: AnalyzeRequest): Promise<AnalyzeResult> {
  return new Analysis(request).run();
}
