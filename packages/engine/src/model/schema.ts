// Los esquemas de lo que se lee de fuera. Los tipos mandan y están escritos a mano; el final del
// archivo comprueba que los esquemas dicen exactamente lo mismo.
import { z } from "zod";
import type { StoredProject } from "./output";
import { isSafePath } from "./paths";
import { MODEL_VERSION } from "./project";

// El worker no permite `eval`: sin esto, zod lo prueba y salta una violación de la CSP. Va antes
// de crear ningún esquema, porque zod lo decide al crearlos.
z.config({ jitless: true });

const text = z.string();
const flag = z.boolean();
const count = z.number();
const filePath = z.string().refine(isSafePath);

/**
 * Sin huecos ni propiedades de más. Una lista con huecos puede medir miles de millones: se descarta
 * antes de recorrerla.
 */
function dense<T extends z.ZodType>(schema: T) {
  const isDense = (value: unknown) =>
    Array.isArray(value) && Object.keys(value).length === value.length;
  return z.custom<unknown>(isDense).pipe(schema);
}
const list = <T extends z.ZodType>(item: T, min = 0) => dense(z.array(item).min(min));

function isPlainObject(value: unknown): boolean {
  if (typeof value !== "object" || value === null) return false;
  const prototype = Object.getPrototypeOf(value);
  const isPlain = prototype === Object.prototype || prototype === null;
  return isPlain && Object.getOwnPropertySymbols(value).length === 0;
}

/**
 * `z.record` se salta la clave `__proto__`, que se perdería sin validar. Se comprueba como pares y
 * se vuelve a montar con `fromEntries`, que la deja como propia sin tocar el prototipo. Sin
 * genéricos: con uno, TypeScript elige el `fromEntries` que devuelve `any`.
 */
const params = z
  .custom<object>(isPlainObject)
  .transform((object): unknown => Object.entries(object))
  .pipe(z.array(z.tuple([text, z.union([text, count])])))
  .transform((entries) => Object.fromEntries(entries));

const span = z.strictObject({
  startLine: count,
  startColumn: count,
  endLine: count,
  endColumn: count,
  startOffset: count,
  endOffset: count,
});
const sourceRef = z.strictObject({ path: filePath, span });

const origin = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("zip"), fileName: text }),
  z.strictObject({ kind: z.literal("folder"), folderName: text }),
  z.strictObject({ kind: z.literal("github"), owner: text, repo: text, ref: text }),
  z.strictObject({ kind: z.literal("sample") }),
]);

const fileRole = z.enum(["source", "manifest", "schema", "doc", "config", "other"]);
const skipReason = z.enum([
  "gitignore",
  "dependency",
  "generated",
  "binary",
  "too-large",
  "unsupported",
  "unsafe-path",
  "secret-file",
  "user-excluded",
  "limit",
]);
const failReason = z.enum([
  "timeout",
  "crashed",
  "read-error",
  "grammar-unavailable",
  "adapter-failure",
]);

const fileRecord = z.strictObject({
  path: filePath,
  size: count,
  hash: text.nullable(),
  role: fileRole,
  language: text.nullable(),
  isTest: flag,
  status: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("analyzed") }),
    z.strictObject({ kind: z.literal("partial") }),
    z.strictObject({ kind: z.literal("skipped"), reason: skipReason }),
    z.strictObject({ kind: z.literal("failed"), reason: failReason }),
  ]),
});

const namedText = z.strictObject({ name: text, text });
const typedText = z.strictObject({ type: text, text });
const typeText = z.strictObject({ text });

const docComment = z.strictObject({
  format: z.enum(["jsdoc", "docstring", "xml", "plain"]),
  summary: text,
  description: text,
  params: list(namedText),
  returns: text.nullable(),
  throws: list(typedText),
  examples: list(text),
  deprecated: text.nullable(),
  tags: list(namedText),
  span,
});

const moduleNode = z.strictObject({
  id: text,
  path: filePath,
  language: text,
  name: text,
  namespace: text.nullable(),
  doc: docComment.nullable(),
  symbolIds: list(text),
  exports: list(z.strictObject({ name: text, symbolId: text.nullable(), from: text.nullable() })),
  lineCount: count,
});

const callableInfo = z.strictObject({
  parameters: list(
    z.strictObject({
      name: text,
      type: typeText.nullable(),
      optional: flag,
      rest: flag,
      defaultValue: text.nullable(),
    }),
  ),
  returnType: typeText.nullable(),
  throws: list(z.strictObject({ type: text.nullable(), span })),
  complexity: count,
  lineCount: count,
});

const symbolNode = z.strictObject({
  id: text,
  moduleId: text,
  parentId: text.nullable(),
  kind: z.enum([
    "class",
    "interface",
    "struct",
    "record",
    "enum",
    "enum-member",
    "type-alias",
    "function",
    "method",
    "constructor",
    "property",
    "field",
    "constant",
    "delegate",
    "event",
    "namespace",
    "variable",
  ]),
  name: text,
  qualifiedName: text,
  language: text,
  visibility: z.enum(["public", "protected", "internal", "private"]),
  exported: flag,
  modifiers: list(
    z.enum([
      "static",
      "abstract",
      "async",
      "readonly",
      "generator",
      "override",
      "sealed",
      "virtual",
      "partial",
    ]),
  ),
  decorators: list(text),
  signature: text,
  typeParameters: list(text),
  callable: callableInfo.nullable(),
  valueType: typeText.nullable(),
  doc: docComment.nullable(),
  span,
  nameSpan: span,
  bodyHash: text,
});

const confidence = z.enum(["exact", "inferred", "ambiguous"]);

const relation = z
  .strictObject({
    kind: z.enum(["imports", "extends", "implements", "calls", "instantiates"]),
    from: text,
    targets: list(
      z.discriminatedUnion("kind", [
        z.strictObject({ kind: z.literal("symbol"), id: text }),
        z.strictObject({ kind: z.literal("module"), id: text }),
        z.strictObject({
          kind: z.literal("external"),
          name: text,
          packageName: text.nullable(),
        }),
      ]),
    ),
    confidence,
    at: sourceRef,
  })
  .refine(
    ({ targets, confidence }) =>
      targets.length === 1 || (targets.length > 1 && confidence === "ambiguous"),
  );

const endpoint = z.strictObject({
  method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS", "WEBSOCKET", "ANY"]),
  path: text,
  rawPath: text,
  framework: text,
  handlerId: text.nullable(),
  confidence,
  at: sourceRef,
});

const dataEntity = z.strictObject({
  name: text,
  source: z.enum(["prisma", "sql"]),
  fields: list(
    z.strictObject({ name: text, type: text, nullable: flag, primaryKey: flag, unique: flag }),
  ),
  relations: list(
    z.strictObject({
      toEntity: text,
      fromFields: list(text),
      toFields: list(text),
      cardinality: z.enum(["one-to-one", "one-to-many", "many-to-many"]),
    }),
  ),
  at: sourceRef,
});

const missing = z.strictObject({
  status: z.literal("missing"),
  lookedIn: list(filePath),
  sought: z.literal(true).optional(),
});

function fact<T extends z.ZodType>(value: T) {
  return z.discriminatedUnion("status", [
    // Ningún dato sin origen, y con una sola opción no hay conflicto.
    z.strictObject({ status: z.literal("found"), value, sources: list(sourceRef, 1) }),
    z.strictObject({
      status: z.literal("conflict"),
      options: list(z.strictObject({ value, source: sourceRef }), 2),
    }),
    missing,
  ]);
}

function factList<T extends z.ZodType>(value: T) {
  const item = z.strictObject({ value, sources: list(sourceRef, 1), conflict: flag });
  return z.discriminatedUnion("status", [
    z.strictObject({ status: z.literal("found"), items: list(item, 1) }),
    missing,
  ]);
}

const facts = z.strictObject({
  name: fact(text),
  description: fact(text),
  license: fact(text),
  existingReadme: fact(filePath),
  stack: factList(
    z.strictObject({
      name: text,
      version: text.nullable(),
      kind: z.enum(["language", "framework", "tool"]),
    }),
  ),
  requirements: factList(z.strictObject({ name: text, range: text })),
  packageManager: factList(z.strictObject({ name: text, version: text.nullable() })),
  install: factList(text),
  scripts: factList(z.strictObject({ name: text, command: text })),
  environment: factList(z.strictObject({ name: text, hasExample: flag })),
  docker: factList(
    z.strictObject({
      kind: z.enum(["service", "dockerfile"]),
      name: text,
      onDemand: z.literal(true).optional(),
    }),
  ),
  tests: factList(z.strictObject({ framework: text, script: text.nullable() })),
  structure: factList(z.strictObject({ path: filePath, fileCount: count })),
});

const coverage = z.strictObject({
  documented: count,
  total: count,
  byModule: list(z.strictObject({ moduleId: text, documented: count, total: count })),
  missing: list(
    z.strictObject({
      symbolId: text,
      importance: count,
      reasons: list(z.enum(["exported", "endpoint", "called", "complex"])),
    }),
  ),
});

const diagnostic = z.strictObject({
  severity: z.enum(["info", "warning", "error"]),
  code: z.enum([
    "syntax-error",
    "parse-timeout",
    "file-too-large",
    "limit-reached",
    "unresolved-import",
    "secret-redacted",
    "adapter-failure",
    "parse-crashed",
    "grammar-unavailable",
    "read-error",
    "manifest-invalid",
    "schema-unsupported",
    "unsafe-path",
  ]),
  params,
  at: z.strictObject({ path: filePath, span: span.nullable() }).nullable(),
});

const projectModel = z.strictObject({
  modelVersion: z.literal(MODEL_VERSION),
  name: text,
  origin,
  files: list(fileRecord),
  modules: list(moduleNode),
  symbols: list(symbolNode),
  relations: list(relation),
  endpoints: list(endpoint),
  entities: list(dataEntity),
  facts,
  coverage,
  diagnostics: list(diagnostic),
});

export const storedProjectSchema = z.strictObject({
  model: projectModel,
  sources: list(dense(z.tuple([filePath, text]))),
});

// --- R12: si un tipo y su esquema dejan de coincidir, esto no compila. ---

/** Aplana lo que infiere zod para poder comparar la identidad, no solo la asignabilidad. */
type Flat<T> = T extends object ? { [K in keyof T]: Flat<T[K]> } : T;
/** Distingue también un campo opcional, uno de más y un `any`. */
export type Same<A, B> =
  (<G>() => G extends Flat<A> ? 1 : 2) extends <G>() => G extends Flat<B> ? 1 : 2 ? true : false;
type Assert<T extends true> = T;

export type SchemaMatchesTypes = Assert<Same<z.infer<typeof storedProjectSchema>, StoredProject>>;
