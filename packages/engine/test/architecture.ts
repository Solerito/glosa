// Detector de dependencias prohibidas en el motor. No lee el disco: recibe el texto.
// Recorre el texto una sola vez para separar el código de comentarios, textos y
// expresiones regulares, y después mira los tokens. No usa la API de TypeScript.
//
// No es un analizador sintáctico. Límites aceptados:
// - Una expresión regular detrás de `)` se lee como división (haría falta emparejar
//   paréntesis). Si lleva un acento grave, se puede perder el resto del archivo, no solo
//   la línea; `fetch` lo sigue parando el compilador.
// - Un miembro propio llamado `fetch`, `window` o `document` puede dar un falso positivo:
//   es visible y nunca oculta nada. Si ocurre, se renombra.
// - Con muchas `=/[` sin cerrar el tiempo es cuadrático: solo se analiza nuestro `src`.
// - No ve `import()` con nombre calculado ni el acceso indirecto a `globalThis`.
import { isBuiltin } from "node:module";
import { posix } from "node:path";

export interface Violation {
  kind: "import" | "global" | "reference";
  name: string;
  line: number;
}

export interface Token {
  /** `template` es un trozo de una plantilla con `${}`; `regex`, una expresión regular entera. */
  type: "word" | "string" | "template" | "regex" | "punct" | "other";
  value: string;
  line: number;
}

const FORBIDDEN_PACKAGES = ["react", "react-dom", "next"];
const FORBIDDEN_GLOBALS = new Set([
  "fetch",
  "XMLHttpRequest",
  "WebSocket",
  "EventSource",
  "document",
  "window",
  "navigator",
  "localStorage",
  "sessionStorage",
]);
const GLOBAL_OBJECTS = new Set(["globalThis", "self", "window"]);
/** Palabras tras las que una barra abre una expresión regular y no divide. */
const BEFORE_REGEX = new Set([
  "return",
  "typeof",
  "case",
  "in",
  "of",
  "delete",
  "void",
  "throw",
  "new",
  "instanceof",
  "yield",
  "await",
  "else",
  "do",
]);
/** Lo que puede ir delante de la clave de una propiedad en un objeto o un tipo. */
const BEFORE_KEY = new Set(["{", ",", ";", "readonly", "public", "private", "protected"]);

const WORD_START = /[\p{ID_Start}$_]/u;
const WORD_PART = /[\p{ID_Continue}$\u200C\u200D]/u;
const SPACE = /\s/;
/** `/// <reference ...>` carga tipos de Node o del DOM y anula `types: []` y `lib`. */
const REFERENCE_DIRECTIVE = /^\/\/\/\s*<reference\b/;

export function findViolations(source: string): Violation[] {
  const { tokens, violations } = tokenize(source);

  for (const [i, token] of tokens.entries()) {
    if (token.type === "string" && isSpecifier(tokens, i) && isForbiddenModule(token.value)) {
      violations.push({ kind: "import", name: token.value, line: token.line });
    } else if (isForbiddenGlobal(tokens, i)) {
      violations.push({ kind: "global", name: token.value, line: token.line });
    }
  }
  return violations;
}

/** Qué puede importar cada carpeta de `src`, además de a sí misma. */
interface Layer {
  folders: string[];
  /** Un archivo suelto de otra carpeta, sin abrir la carpeta entera. */
  modules?: string[];
  packages: string[];
}
const ONLY_MODEL: Layer = { folders: ["model"], packages: [] };
// `Map`: una carpeta llamada `constructor` tampoco está en la tabla.
const LAYERS = new Map<string, Layer>([
  ["model", { folders: [], packages: ["zod"] }],
  ["parsing", { folders: ["model"], packages: ["web-tree-sitter"] }],
  ["input", ONLY_MODEL],
  // Para leer `pyproject.toml` y Compose.
  ["analysis", { folders: ["model"], packages: ["smol-toml", "yaml"] }],
  ["security", ONLY_MODEL],
  ["generators", ONLY_MODEL],
  // Solo quien escribe el zip.
  ["generators/export", { folders: ["model"], packages: ["fflate"] }],
  // Solo quien parte un README ya escrito, y de él solo la lectura de bloques.
  ["generators/readme", { folders: ["model"], packages: ["markdown-it"] }],
  // Solo quien coloca los diagramas. `mermaid` es de las pruebas: en `src` no entra.
  ["generators/diagrams", { folders: ["model"], packages: ["@dagrejs/dagre"] }],
  ["adapters", { folders: ["model", "parsing"], packages: [] }],
  // `pyproject.toml` dice desde qué carpetas se importa.
  ["adapters/python", { folders: ["model", "parsing"], packages: ["smol-toml"] }],
  ["linking", { folders: ["model"], modules: ["adapters/types"], packages: [] }],
  ["explain", { folders: ["model", "security"], packages: ["zod"] }],
  ["protocol.ts", ONLY_MODEL],
]);
/** Los archivos de la raíz que unen piezas. */
const UNRESTRICTED = new Set(["index.ts", "analyze.ts"]);

interface ImportRef {
  specifier: string | null;
  line: number;
}

export interface LayerViolation {
  name: string;
  line: number;
}

/** `file` es la ruta dentro de `src`, con `/`. */
export function findLayerViolations(file: string, source: string): LayerViolation[] {
  if (UNRESTRICTED.has(file)) return [];
  const area = file.split("/")[0] ?? file;
  // Una subcarpeta con sus propias reglas manda sobre la carpeta.
  const layer = LAYERS.get(file.split("/").slice(0, 2).join("/")) ?? LAYERS.get(area);
  if (!layer) return [{ name: `${area} no está en la tabla`, line: 1 }];

  return findImports(source).flatMap(({ specifier, line }) => {
    if (specifier === null) return [{ name: "import calculado", line }];
    return mayImport(file, area, layer, specifier) ? [] : [{ name: specifier, line }];
  });
}

function mayImport(file: string, area: string, layer: Layer, specifier: string): boolean {
  if (isUnreadable(specifier)) return false;
  if (!/^\.\.?(\/|$)/.test(specifier)) {
    const parts = specifier.split("/");
    const name = parts.slice(0, specifier.startsWith("@") ? 2 : 1).join("/");
    return layer.packages.includes(name);
  }
  const target = posix.join(posix.dirname(file), specifier).replace(/\.[cm]?[jt]sx?$|\/$/, "");
  // Lo que se sale de `src` empieza por `..`, que no es ninguna carpeta de la tabla.
  const folder = target.split("/")[0] ?? target;
  return folder === area || layer.folders.includes(folder) || !!layer.modules?.includes(target);
}

/** Todo lo que carga otro módulo; `null` si su nombre se calcula y no se puede comprobar. */
function findImports(source: string): ImportRef[] {
  const { tokens } = tokenize(source);
  return tokens.flatMap((token, i): ImportRef[] => {
    if (isComputedImport(tokens, i)) return [{ specifier: null, line: token.line }];
    // El texto con que empieza un nombre calculado (`"../" + name`) no es un módulo.
    const isName = token.type === "string" && isSpecifier(tokens, i);
    return isName && !isComputedImport(tokens, calleeIndex(tokens, i))
      ? [{ specifier: token.value, line: token.line }]
      : [];
  });
}

/** `import(name)`, `import("a" + b)` y las plantillas con `${}`. */
function isComputedImport(tokens: Token[], i: number): boolean {
  const word = tokens[i]?.value;
  if (word !== "import" && word !== "require") return false;
  const previous = tokens[i - 1]?.value;
  if (previous === "." || previous === "?.") return false;
  const open = tokens[i + 1]?.value === "?." ? i + 2 : i + 1;
  if (tokens[open]?.value !== "(") return false;
  const after = tokens[open + 2]?.value;
  return !(tokens[open + 1]?.type === "string" && (after === ")" || after === ","));
}

/** Con escapes no se sabe qué módulo es sin descodificarlo: no se admite. */
const isUnreadable = (specifier: string) => specifier.includes("\\");

function isForbiddenModule(specifier: string): boolean {
  if (isUnreadable(specifier)) return true;
  if (specifier.startsWith("node:") || isBuiltin(specifier)) return true;
  return FORBIDDEN_PACKAGES.some((name) => specifier === name || specifier.startsWith(`${name}/`));
}

/** `from "x"`, `import "x"`, `import("x")`, `require("x")` y `require?.("x")`. */
function isSpecifier(tokens: Token[], i: number): boolean {
  const previous = tokens[i - 1];
  if (previous?.type === "word") return previous.value === "from" || previous.value === "import";
  const callee = tokens[calleeIndex(tokens, i)];
  return callee?.type === "word" && (callee.value === "import" || callee.value === "require");
}

/** Dónde está lo que se llama con `tokens[i]` de primer argumento; -1 si no es un argumento. */
function calleeIndex(tokens: Token[], i: number): number {
  if (tokens[i - 1]?.value !== "(") return -1;
  return tokens[i - 2]?.value === "?." ? i - 3 : i - 2;
}

function isForbiddenGlobal(tokens: Token[], i: number): boolean {
  const token = tokens[i];
  if (token === undefined) return false;
  const previous = tokens[i - 1]?.value;

  // globalThis["fetch"]
  if (token.type === "string") {
    const object = tokens[i - 2]?.value;
    return (
      previous === "[" &&
      object !== undefined &&
      GLOBAL_OBJECTS.has(object) &&
      FORBIDDEN_GLOBALS.has(token.value)
    );
  }
  if (token.type !== "word" || !FORBIDDEN_GLOBALS.has(token.value)) return false;

  // Miembro de otro objeto (`cache.fetch`), salvo que el objeto sea el global.
  if (previous === "." || previous === "?.") {
    const object = tokens[i - 2]?.value;
    return object !== undefined && GLOBAL_OBJECTS.has(object);
  }
  if (previous === "#") return false;

  // Clave de propiedad: `{ document: 1 }` o `window?: number`.
  const next = tokens[i + 1]?.value;
  const isKey = next === ":" || (next === "?" && tokens[i + 2]?.value === ":");
  return !(isKey && previous !== undefined && BEFORE_KEY.has(previous));
}

/** Las directivas van en comentarios, así que se señalan mientras se separan los tokens. */
export function tokenize(source: string): { tokens: Token[]; violations: Violation[] } {
  const tokens: Token[] = [];
  const violations: Violation[] = [];
  /** Llaves abiertas; `true` si la llave es la de un `${` de una plantilla. */
  const braces: boolean[] = [];
  let line = 1;
  let i = 0;

  const push = (type: Token["type"], value: string, at = line) => {
    tokens.push({ type, value, line: at });
  };

  /** Lee el texto de una plantilla hasta su cierre o hasta el siguiente `${`. */
  const readTemplate = (isFirstPart: boolean) => {
    const startLine = line;
    let value = "";
    while (i < source.length) {
      const char = source.charAt(i);
      if (char === "`") {
        i += 1;
        // Solo una plantilla sin `${}` vale como nombre de módulo.
        push(isFirstPart ? "string" : "template", value, startLine);
        return;
      }
      if (char === "$" && source.charAt(i + 1) === "{") {
        i += 2;
        braces.push(true);
        push("template", value, startLine);
        push("other", "${", startLine);
        return;
      }
      const length = char === "\\" ? 2 : 1;
      const part = source.slice(i, i + length);
      if (part.includes("\n")) line += 1;
      value += part;
      i += length;
    }
  };

  const readQuoted = (quote: string) => {
    let value = "";
    i += 1;
    // Un texto entre comillas no cruza líneas: así un fallo no se arrastra.
    while (i < source.length && source.charAt(i) !== quote && source.charAt(i) !== "\n") {
      const length = source.charAt(i) === "\\" ? 2 : 1;
      const part = source.slice(i, i + length);
      if (part.includes("\n")) line += 1;
      value += part;
      i += length;
    }
    if (source.charAt(i) === quote) i += 1;
    push("string", value);
  };

  /** Devuelve `false` si en esa línea no hay una barra de cierre. */
  const skipRegex = (): boolean => {
    let inClass = false;
    for (let end = i + 1; end < source.length && source.charAt(end) !== "\n"; end += 1) {
      const char = source.charAt(end);
      if (char === "\\") end += 1;
      else if (char === "[") inClass = true;
      else if (char === "]") inClass = false;
      else if (char === "/" && !inClass) {
        push("regex", source.slice(i, end + 1));
        i = end + 1;
        return true;
      }
    }
    return false;
  };

  /** Palabra clave tras la que puede ir una expresión; `stats.new` es un miembro, no lo es. */
  const isKeyword = (index: number): boolean => {
    const before = tokens[index - 1]?.value;
    return BEFORE_REGEX.has(tokens[index]?.value ?? "") && before !== "." && before !== "?.";
  };

  /** Si el token cierra un valor, lo que le sigue es un operador. */
  const endsValue = (index: number): boolean => {
    const token = tokens[index];
    if (token === undefined) return false;
    if (token.type === "word") return !isKeyword(index);
    if (token.type === "punct") return token.value === ")" || token.value === "]";
    return token.value !== "${";
  };

  const regexAllowed = (): boolean => {
    const last = tokens.length - 1;
    const previous = tokens[last];
    if (previous === undefined) return true;
    if (previous.type !== "punct") return !endsValue(last);
    if (previous.value === "++" || previous.value === "--") return false;
    // `a! / 2` es la aserción de TypeScript; `!/x/.test(a)` es la negación.
    if (previous.value === "!") return !endsValue(last - 1);
    return !endsValue(last);
  };

  while (i < source.length) {
    const char = source.charAt(i);
    const next = source.charAt(i + 1);

    if (char === "\n") {
      line += 1;
      i += 1;
    } else if (SPACE.test(char)) {
      i += 1;
    } else if (char === "/" && next === "/") {
      const end = source.indexOf("\n", i);
      const stop = end === -1 ? source.length : end;
      const comment = source.slice(i, stop);
      if (REFERENCE_DIRECTIVE.test(comment)) {
        violations.push({ kind: "reference", name: comment.slice(3).trim(), line });
      }
      i = stop;
    } else if (char === "/" && next === "*") {
      const end = source.indexOf("*/", i + 2);
      const stop = end === -1 ? source.length : end + 2;
      for (; i < stop; i += 1) if (source.charAt(i) === "\n") line += 1;
    } else if (char === '"' || char === "'") {
      readQuoted(char);
    } else if (char === "`") {
      i += 1;
      readTemplate(true);
    } else if (char === "/" && regexAllowed() && skipRegex()) {
      // Ya consumida.
    } else if (WORD_START.test(char) || (char >= "0" && char <= "9")) {
      let end = i + 1;
      while (end < source.length && WORD_PART.test(source.charAt(end))) end += 1;
      push(WORD_START.test(char) ? "word" : "other", source.slice(i, end));
      i = end;
    } else if (char === "{") {
      braces.push(false);
      push("punct", char);
      i += 1;
    } else if (char === "}") {
      i += 1;
      if (braces.pop() === true) readTemplate(false);
      else push("punct", char);
    } else if (source.startsWith("...", i)) {
      push("punct", "...");
      i += 3;
    } else if ((char === "+" || char === "-") && next === char) {
      push("punct", char + next);
      i += 2;
    } else if (char === "?" && next === ".") {
      push("punct", "?.");
      i += 2;
    } else {
      push("punct", char);
      i += 1;
    }
  }
  return { tokens, violations };
}
