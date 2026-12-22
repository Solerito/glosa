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

export interface Violation {
  kind: "import" | "global" | "reference";
  name: string;
  line: number;
}

interface Token {
  type: "word" | "string" | "punct" | "other";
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

function isForbiddenModule(specifier: string): boolean {
  if (specifier.startsWith("node:") || isBuiltin(specifier)) return true;
  return FORBIDDEN_PACKAGES.some((name) => specifier === name || specifier.startsWith(`${name}/`));
}

/** `from "x"`, `import "x"`, `import("x")` y `require("x")`. */
function isSpecifier(tokens: Token[], i: number): boolean {
  const previous = tokens[i - 1];
  if (previous?.type === "word") return previous.value === "from" || previous.value === "import";
  if (previous?.value !== "(") return false;
  const callee = tokens[i - 2];
  return callee?.type === "word" && (callee.value === "import" || callee.value === "require");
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
function tokenize(source: string): { tokens: Token[]; violations: Violation[] } {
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
        push(isFirstPart ? "string" : "other", value, startLine);
        return;
      }
      if (char === "$" && source.charAt(i + 1) === "{") {
        i += 2;
        braces.push(true);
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
        i = end + 1;
        push("other", "regex");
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
