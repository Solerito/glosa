// `.env.example`: solo los nombres. Un valor puede ocupar varias líneas que parecen nombres, así que
// ante la duda se pierde un nombre antes que enseñar un trozo de un valor.
import { ENV_EXAMPLE_FILES } from "../../model/conventions";
import { BEGIN, type Block, isOpen, newBlock, scanLine } from "./env-blocks";
import type { Claims, ManifestReader } from "./reader";
import { type Line, linesOf, spansOf } from "./text";

const ASSIGNMENT = /^[ \t]*(?:export[ \t]+)?([A-Za-z_][A-Za-z0-9_]*)[ \t]*=/;
/** Comentada, solo como `# PORT=3000`: lo demás es prosa. */
const COMMENTED = /^[ \t]*#+[ \t]*(?:export[ \t]+)?([A-Z_][A-Z0-9_]*)=/;
/**
 * Una asignación que no da nombre, pero que se entiende: `my-key=a`, `host: b`. No lo es si abre un
 * bloque al estilo YAML, como `key: |`.
 */
const OTHER_ASSIGNMENT = /^[ \t]*(?:export[ \t]+)?[A-Za-z_][\w.-]*[ \t]*[=:][ \t]*[^\s|>]/;
/** Un valor escrito debajo de su nombre. */
const STARTS_VALUE = /^[ \t]*(?:["'`]|-----BEGIN)/;
/** Lo comentado que puede seguir en más líneas, aunque no dé nombre. */
const COMMENTED_VALUE = /^[ \t]*#+[ \t]*(?:export[ \t]+)?[A-Za-z_][\w.-]*[ \t]*[=:][ \t]*["'`{[]/;
const COMMENTED_PEM = new RegExp(`^[ \\t]*#+[ \\t]*${BEGIN} [A-Z0-9 ]*-----[ \\t]*$`);
const COMMENT_PREFIX = /^[ \t]*#+[ \t]*/;
/** Más largo y de una sola pieza: puede ser el primer trozo de un valor partido. */
const OPAQUE = /^[A-Za-z0-9+/_-]{40,}={0,2}$/;
/** Un nombre sin `_` que no se confunde con un trozo en base64 o base32. */
const PLAIN_UPPER = /^[A-Z]{1,12}\d{0,2}$/;

/**
 * Sin valor, `aGVsbG8=` parece un nombre. Uno de verdad lleva `_` o no mezcla mayúsculas y
 * minúsculas, y es corto.
 */
const looksLikeName = (name: string): boolean =>
  name.includes("_") ||
  (name.length <= 20 && (name === name.toUpperCase() || name === name.toLowerCase()));

/** Lo que se sabe de las líneas de atrás. */
interface Reading {
  block: Block | null;
  /** El bloque abierto está en líneas comentadas. */
  isCommented: boolean;
  /** Cómo queda la duda cuando el bloque se cierre. */
  doubtAfter: boolean;
  /** Hay una línea sin entender: no se acepta ningún nombre hasta una en blanco. */
  isDoubtful: boolean;
  /** Ha pasado un valor largo que puede estar partido. */
  isSuspicious: boolean;
  /** La línea anterior era un nombre sin valor: en esta puede estar el valor. */
  isBelowEmpty: boolean;
}

/** Deja abierto en `reading` lo que la línea no cierre. */
function open(reading: Reading, block: Block, isCommented: boolean, doubtAfter: boolean): boolean {
  if (!isOpen(block)) return false;
  Object.assign(reading, { block, isCommented, doubtAfter });
  return true;
}

/** Una línea de un bloque abierto. `false` si el bloque era comentado y esta ya no lo es. */
function skipped(reading: Reading, block: Block, text: string): boolean {
  let from = 0;
  if (reading.isCommented) {
    const prefix = COMMENT_PREFIX.exec(text);
    if (!prefix) {
      reading.block = null;
      reading.isDoubtful = true;
      return false;
    }
    from = prefix[0].length;
  }
  scanLine(block, text, from, -1);
  if (!isOpen(block)) {
    reading.block = null;
    reading.isDoubtful = reading.doubtAfter;
  }
  return true;
}

/** Una línea que no da nombre: puede abrir un bloque o dejar la duda. */
function other(reading: Reading, text: string, isComment: boolean): void {
  const block = newBlock();
  if (isComment) {
    if (!COMMENTED_PEM.test(text) && !COMMENTED_VALUE.test(text)) return;
    const from = COMMENT_PREFIX.exec(text)?.[0].length ?? 0;
    scanLine(block, text, from, -1);
    open(reading, block, true, reading.isDoubtful);
    return;
  }
  scanLine(block, text, 0, text.length - text.trimStart().length);
  const isUnderstood = OTHER_ASSIGNMENT.test(text);
  const doubtAfter = reading.isDoubtful || !(isUnderstood || STARTS_VALUE.test(text));
  if (!open(reading, block, false, doubtAfter) && !isUnderstood) reading.isDoubtful = true;
}

/** Lee una asignación y devuelve su nombre, si se puede enseñar. */
function assignment(reading: Reading, line: Line, match: RegExpExecArray, isComment: boolean) {
  const name = match[1] ?? "";
  const rest = line.text.slice(match[0].length);
  const value = rest.trim();
  const isBelowEmpty = reading.isBelowEmpty;
  reading.isBelowEmpty = value === "";
  // `abc==` es el final de un valor en base64.
  if (value.startsWith("=")) reading.isDoubtful = true;

  let isName = !reading.isDoubtful;
  if (isName && value === "") {
    isName = looksLikeName(name);
    if (reading.isSuspicious) isName &&= name.includes("_");
    if (isBelowEmpty) isName &&= name.includes("_") || PLAIN_UPPER.test(name);
  }
  if (OPAQUE.test(value)) reading.isSuspicious = true;

  const block = newBlock();
  const valueAt = match[0].length + rest.length - rest.trimStart().length;
  scanLine(block, line.text, match[0].length, valueAt);
  open(reading, block, isComment, reading.isDoubtful);
  return isName ? name : null;
}

function read(text: string): Claims {
  const spans = spansOf(text);
  const found: NonNullable<Claims["environment"]> = [];
  const reading: Reading = {
    block: null,
    isCommented: false,
    doubtAfter: false,
    isDoubtful: false,
    isSuspicious: false,
    isBelowEmpty: false,
  };

  for (const line of linesOf(text)) {
    if (reading.block && skipped(reading, reading.block, line.text)) continue;
    const trimmed = line.text.trim();
    if (trimmed === "") {
      Object.assign(reading, { isDoubtful: false, isSuspicious: false, isBelowEmpty: false });
      continue;
    }
    const isComment = trimmed.startsWith("#");
    const match = (isComment ? COMMENTED : ASSIGNMENT).exec(line.text);
    if (!match) {
      reading.isBelowEmpty = false;
      other(reading, line.text, isComment);
      continue;
    }
    const name = assignment(reading, line, match, isComment);
    if (name === null) continue;
    // El último del encaje: `port` está también dentro de `export port=`.
    const start = line.offset + match[0].lastIndexOf(name);
    found.push({ value: { name, hasExample: true }, span: spans(start, start + name.length) });
  }
  return { environment: found };
}

export const envExample: ManifestReader = {
  names: ENV_EXAMPLE_FILES,
  matches: (name) => ENV_EXAMPLE_FILES.includes(name),
  gives: ["environment"],
  read: ({ text }) => read(text),
};
