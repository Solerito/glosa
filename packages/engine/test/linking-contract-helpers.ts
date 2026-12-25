// Extracciones escritas a mano para probar el enlazador sin ningún lenguaje. Cada cosa lleva como
// posición el orden en que se ha creado.
import {
  type ExtractedEndpoint,
  type ExtractedSymbol,
  type FileExtraction,
  moduleId,
  type RawImport,
  type RawMount,
  type RawReference,
  type Span,
  symbolId,
} from "../src";

let next = 0;

function span(): Span {
  next += 1;
  return {
    startLine: 1,
    startColumn: next,
    endLine: 1,
    endColumn: next + 1,
    startOffset: next,
    endOffset: next + 1,
  };
}

/** `Clase.metodo` es un miembro de `Clase`, que tiene que ir antes. */
export function sym(
  path: string,
  qualifiedName: string,
  kind: ExtractedSymbol["kind"] = "function",
  extra: Partial<ExtractedSymbol> = {},
): ExtractedSymbol {
  const dot = qualifiedName.lastIndexOf(".");
  const callable = { parameters: [], returnType: null, throws: [], complexity: 1, lineCount: 1 };
  return {
    id: symbolId(path, qualifiedName, 0),
    moduleId: moduleId(path),
    parentId: dot < 0 ? null : symbolId(path, qualifiedName.slice(0, dot), 0),
    kind,
    name: qualifiedName.slice(dot + 1),
    qualifiedName,
    language: "x",
    visibility: "public",
    exported: true,
    modifiers: [],
    decorators: [],
    signature: qualifiedName,
    typeParameters: [],
    callable: kind === "function" || kind === "method" ? callable : null,
    valueType: null,
    doc: null,
    span: span(),
    nameSpan: span(),
    hashText: "",
    ...extra,
  };
}

/** `names`: `[de fuera, de dentro]` y, si puede ser un submódulo, su especificador. */
export function imported(
  specifier: string,
  ...names: (readonly [string, string, string?])[]
): RawImport {
  return {
    specifier,
    kind: "static",
    typeOnly: false,
    names: names.map(([imported, local, submodule]) => ({
      imported,
      local,
      ...(submodule !== undefined && { submodule }),
    })),
    span: span(),
  };
}

/** `from`: el archivo, o `archivo#Simbolo`. */
export function ref(
  from: string,
  name: string,
  receiver: RawReference["receiver"] = { kind: "none" },
  extra: Partial<RawReference> = {},
): RawReference {
  const [path = "", qualified] = from.split("#");
  return {
    kind: "calls",
    from: qualified === undefined ? moduleId(path) : symbolId(path, qualified, 0),
    name,
    span: span(),
    receiver,
    builtinName: false,
    ...extra,
  };
}

export const mount = (
  router: string,
  child: string,
  prefix: string,
  extra: Partial<RawMount> = {},
): RawMount => ({
  router,
  child: { kind: "name", name: child },
  prefix,
  prefixFrom: null,
  isExact: true,
  passes: false,
  span: span(),
  ...extra,
});

export const endpoint = (
  path: string,
  route: string,
  extra: Partial<ExtractedEndpoint> = {},
): ExtractedEndpoint => ({
  method: "GET",
  path: route,
  rawPath: route,
  framework: "f",
  handlerId: null,
  confidence: "exact",
  at: { path, span: span() },
  router: null,
  handler: null,
  ...extra,
});

type Parts = Partial<
  Pick<
    FileExtraction,
    "symbols" | "imports" | "references" | "endpoints" | "mounts" | "routers" | "open" | "verbs"
  >
> & { exports?: string[] };

export function source(path: string, parts: Parts = {}): FileExtraction {
  const { symbols = [], exports = [], open, verbs, ...rest } = parts;
  return {
    module: {
      id: moduleId(path),
      path,
      language: "x",
      name: path,
      namespace: null,
      doc: null,
      symbolIds: symbols.filter(({ parentId }) => parentId === null).map(({ id }) => id),
      exports: exports.map((name) => ({ name, symbolId: symbolId(path, name, 0), from: null })),
      lineCount: 1,
    },
    symbols,
    imports: [],
    references: [],
    endpoints: [],
    mounts: [],
    routers: [],
    constants: [],
    diagnostics: [],
    ...(open && { open }),
    ...(verbs && { verbs }),
    ...rest,
  };
}
