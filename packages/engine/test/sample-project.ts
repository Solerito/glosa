// Un proyecto guardado que rellena todos los campos y variantes del modelo. Las listas
// `Record<Unión, true>` obligan a añadir aquí cualquier variante nueva.
import {
  type CoverageReason,
  type Diagnostic,
  type FailReason,
  type FileRecord,
  type FileRole,
  MODEL_VERSION,
  type Modifier,
  moduleId,
  type ProjectModel,
  type SkipReason,
  type Span,
  type StoredProject,
  type SymbolKind,
  type SymbolNode,
  symbolId,
} from "../src";

const keys = <K extends string>(record: Record<K, true>) => Object.keys(record) as K[];

export const ROLES = keys<FileRole>({
  source: true,
  manifest: true,
  schema: true,
  doc: true,
  config: true,
  other: true,
});
export const SKIP_REASONS = keys<SkipReason>({
  gitignore: true,
  dependency: true,
  generated: true,
  binary: true,
  "too-large": true,
  unsupported: true,
  "unsafe-path": true,
  "secret-file": true,
  "user-excluded": true,
  limit: true,
});
export const FAIL_REASONS = keys<FailReason>({
  timeout: true,
  crashed: true,
  "read-error": true,
  "grammar-unavailable": true,
  "adapter-failure": true,
});
export const SYMBOL_KINDS = keys<SymbolKind>({
  class: true,
  interface: true,
  struct: true,
  record: true,
  enum: true,
  "enum-member": true,
  "type-alias": true,
  function: true,
  method: true,
  constructor: true,
  property: true,
  field: true,
  constant: true,
  delegate: true,
  event: true,
  namespace: true,
  variable: true,
});
const MODIFIERS = keys<Modifier>({
  static: true,
  abstract: true,
  async: true,
  readonly: true,
  generator: true,
  override: true,
  sealed: true,
  virtual: true,
  partial: true,
});
export const DIAGNOSTIC_CODES = keys<Diagnostic["code"]>({
  "syntax-error": true,
  "parse-timeout": true,
  "file-too-large": true,
  "limit-reached": true,
  "unresolved-import": true,
  "secret-redacted": true,
  "adapter-failure": true,
  "parse-crashed": true,
  "grammar-unavailable": true,
  "read-error": true,
  "unsafe-path": true,
});
export const COVERAGE_REASONS = keys<CoverageReason>({
  exported: true,
  endpoint: true,
  called: true,
  complex: true,
});

export const CART = "src/cart.ts";
export const UTIL = "src/util.py";
export const README = "README.md";
export const SKIPPED = "skip/0.bin";

const span = (): Span => ({
  startLine: 1,
  startColumn: 0,
  endLine: 2,
  endColumn: 1,
  startOffset: 0,
  endOffset: 10,
});

function files(): FileRecord[] {
  const file = (path: string, status: FileRecord["status"], role: FileRole = "source") => ({
    path,
    size: 10,
    hash: status.kind === "skipped" ? null : "a".repeat(64),
    role,
    language: role === "source" ? "typescript" : null,
    isTest: false,
    status,
  });
  return [
    file(CART, { kind: "analyzed" }),
    file(UTIL, { kind: "partial" }),
    ...ROLES.map((role) => file(`roles/${role}`, { kind: "analyzed" }, role)),
    ...SKIP_REASONS.map((reason, i) => file(`skip/${i}.bin`, { kind: "skipped", reason })),
    ...FAIL_REASONS.map((reason, i) => file(`failed/${i}.ts`, { kind: "failed", reason })),
    file(README, { kind: "analyzed" }, "doc"),
    file("__proto__", { kind: "analyzed" }),
    file("constructor", { kind: "analyzed" }),
  ];
}

function symbol(
  path: string,
  kind: SymbolKind,
  name: string,
  rest: Partial<SymbolNode> = {},
): SymbolNode {
  return {
    id: symbolId(path, name, 0),
    moduleId: moduleId(path),
    parentId: null,
    kind,
    name,
    qualifiedName: name,
    language: "typescript",
    visibility: "public",
    exported: true,
    modifiers: [],
    decorators: [],
    signature: name,
    typeParameters: [],
    callable: null,
    valueType: null,
    doc: null,
    span: span(),
    nameSpan: span(),
    bodyHash: "b".repeat(64),
    ...rest,
  };
}

function symbols(): SymbolNode[] {
  const parent = symbolId(CART, "class", 0);
  const perKind = SYMBOL_KINDS.map((kind) =>
    symbol(CART, kind, kind, kind === "class" ? {} : { parentId: parent }),
  );
  const full = symbol(CART, "method", "full", {
    parentId: parent,
    visibility: "private",
    exported: false,
    modifiers: [...MODIFIERS],
    decorators: ["@log()"],
    typeParameters: ["T"],
    callable: {
      parameters: [
        { name: "a", type: { text: "string" }, optional: true, rest: false, defaultValue: '"x"' },
        { name: "b", type: null, optional: false, rest: true, defaultValue: null },
      ],
      returnType: { text: "void" },
      throws: [
        { type: "Error", span: span() },
        { type: null, span: span() },
      ],
      complexity: 3,
      lineCount: 9,
    },
    valueType: { text: "number" },
    doc: {
      format: "jsdoc",
      summary: "Resumen",
      description: "Descripción",
      params: [{ name: "a", text: "primero" }],
      returns: "nada",
      throws: [{ type: "Error", text: "siempre" }],
      examples: ["full()"],
      deprecated: "no usar",
      tags: [{ name: "since", text: "1.0" }],
      span: span(),
    },
  });
  const others = (["docstring", "xml", "plain"] as const).map((format) =>
    symbol(UTIL, "function", format, {
      visibility: format === "xml" ? "protected" : "internal",
      callable: { parameters: [], returnType: null, throws: [], complexity: 1, lineCount: 1 },
      doc: {
        format,
        summary: "",
        description: "",
        params: [],
        returns: null,
        throws: [],
        examples: [],
        deprecated: null,
        tags: [],
        span: span(),
      },
    }),
  );
  const overloads = [0, 1, 2].map((n) =>
    symbol(UTIL, "function", "add", { id: symbolId(UTIL, "add", n) }),
  );
  return [
    ...perKind,
    full,
    ...others,
    ...overloads,
    symbol(UTIL, "variable", "__proto__"),
    symbol(UTIL, "constant", "constructor"),
  ];
}

function model(): ProjectModel {
  const at = () => ({ path: CART, span: span() });
  const all = symbols();
  const first = symbolId(CART, "class", 0);
  return {
    modelVersion: MODEL_VERSION,
    name: "muestra",
    origin: { kind: "github", owner: "o", repo: "r", ref: "main" },
    files: files(),
    modules: [
      {
        id: moduleId(CART),
        path: CART,
        language: "typescript",
        name: "cart",
        namespace: "shop",
        doc: null,
        symbolIds: [first],
        exports: [
          { name: "Cart", symbolId: first, from: null },
          { name: "z", symbolId: null, from: "zod" },
        ],
        lineCount: 20,
      },
      {
        id: moduleId(UTIL),
        path: UTIL,
        language: "python",
        name: "util",
        namespace: null,
        doc: null,
        symbolIds: [],
        exports: [],
        lineCount: 0,
      },
    ],
    symbols: all,
    relations: [
      {
        kind: "imports",
        from: moduleId(CART),
        targets: [{ kind: "module", id: moduleId(UTIL) }],
        confidence: "exact",
        at: at(),
      },
      {
        kind: "extends",
        from: first,
        targets: [{ kind: "external", name: "Base", packageName: "lib" }],
        confidence: "inferred",
        at: at(),
      },
      {
        kind: "implements",
        from: first,
        targets: [{ kind: "external", name: "I", packageName: null }],
        confidence: "exact",
        at: at(),
      },
      {
        kind: "calls",
        from: first,
        targets: [
          { kind: "symbol", id: symbolId(UTIL, "add", 0) },
          { kind: "symbol", id: symbolId(UTIL, "add", 1) },
        ],
        confidence: "ambiguous",
        at: at(),
      },
      {
        kind: "instantiates",
        from: first,
        targets: [{ kind: "symbol", id: first }],
        confidence: "ambiguous",
        at: at(),
      },
    ],
    endpoints: (["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS", "ANY"] as const).map(
      (method, i) => ({
        method,
        path: "/users/:id",
        rawPath: "/users/{id}",
        framework: "express",
        handlerId: i === 0 ? null : first,
        confidence: "exact",
        at: at(),
      }),
    ),
    entities: (["prisma", "sql"] as const).map((source) => ({
      name: source,
      source,
      fields: [{ name: "id", type: "Int", nullable: false, primaryKey: true, unique: true }],
      relations: (["one-to-one", "one-to-many", "many-to-many"] as const).map((cardinality) => ({
        toEntity: "sql",
        fromFields: ["id"],
        toFields: ["id"],
        cardinality,
      })),
      at: at(),
    })),
    facts: {
      name: { status: "found", value: "muestra", sources: [at()] },
      description: {
        status: "conflict",
        options: [
          { value: "a", source: at() },
          { value: "b", source: { path: README, span: span() } },
        ],
      },
      stack: {
        status: "found",
        value: [
          { name: "TypeScript", version: "7.1.2", kind: "language" },
          { name: "React", version: null, kind: "framework" },
          { name: "Vite", version: null, kind: "tool" },
        ],
        sources: [at()],
      },
      requirements: { status: "found", value: [{ name: "node", range: ">=24" }], sources: [at()] },
      packageManager: { status: "missing", lookedIn: ["package.json"] },
      install: { status: "found", value: ["pnpm install"], sources: [at()] },
      scripts: { status: "found", value: [{ name: "test", command: "vitest" }], sources: [at()] },
      environment: { status: "found", value: [{ name: "KEY", hasExample: true }], sources: [at()] },
      docker: {
        status: "found",
        value: { services: ["db"], hasDockerfile: false },
        sources: [at()],
      },
      tests: { status: "found", value: { framework: "vitest", command: null }, sources: [at()] },
      structure: { status: "found", value: [{ path: "src", fileCount: 2 }], sources: [at()] },
      license: { status: "missing", lookedIn: [] },
      existingReadme: { status: "found", value: README, sources: [at()] },
    },
    coverage: {
      documented: 1,
      total: 2,
      byModule: [{ moduleId: moduleId(CART), documented: 1, total: 2 }],
      missing: [{ symbolId: first, importance: 6.5, reasons: [...COVERAGE_REASONS] }],
    },
    diagnostics: [
      ...DIAGNOSTIC_CODES.map((code, i): Diagnostic => {
        // La ruta rechazada no está en `files`: va en `params`, sin `at`.
        const unsafe = code === "unsafe-path";
        return {
          severity: (["info", "warning", "error"] as const)[i % 3] ?? "info",
          code,
          params: unsafe ? { path: "../../x" } : { limit: 5, name: "x" },
          at: unsafe || i === 0 ? null : { path: SKIPPED, span: i === 1 ? null : span() },
        };
      }),
    ],
  };
}

/** Una copia nueva cada vez: las pruebas la modifican. */
export function sampleProject(): StoredProject {
  return {
    model: model(),
    sources: [
      [CART, "export class Cart {}\n"],
      [UTIL, ""],
      ["__proto__", "x"],
    ],
  };
}
