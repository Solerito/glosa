// Lo que se le quita al código antes de dárselo a la gramática. De un `#if` con `#else`, ella solo
// lee la primera rama: si cada una es un trozo completo (miembros o sentencias enteras), se borran
// sus líneas de directiva y salen todas (R5). Ante la duda no se juntan: es mejor que salga solo la
// primera que estropear la lectura del archivo. Se cambia por espacios: las posiciones no se mueven.
import type { Range } from "../shared/source";

export interface Directives {
  /** Todas las líneas que son una directiva, desde el `#`: no son parte de ninguna firma. */
  lines: Range[];
  /** Las que hay que borrar antes de analizar: las de los `#if` juntables y las de conflicto. */
  blanked: Range[];
  /** Las marcas de conflicto de Git, que siguen siendo un error. */
  conflicts: Range[];
}

/** Lo que se ve de una rama, o del código de fuera de todo `#if`. */
interface Branch {
  round: number;
  square: number;
  curly: number;
  /** Por dónde empieza su código y el último signo; `""` si no tiene. */
  first: string;
  last: string;
  hasBrace: boolean;
  hasNamespace: boolean;
  /** Se ha cerrado algo que no se había abierto en ella, o lleva un `#if` que no se junta. */
  isBroken: boolean;
}

interface Group {
  lines: Range[];
  branch: Branch;
  /** El último signo de código antes del `#if`. */
  before: string;
  /** Por dónde empieza el código de su primera rama que lo tiene. */
  first: string;
  hasElse: boolean;
  isJoinable: boolean;
}

/** Un grupo que se puede juntar si lo que venga detrás no lo continúa. */
interface Pending {
  lines: Range[];
  outer: Branch;
}

/** Cómo acaba la línea: dentro de un comentario o de una cadena que sigue en la de abajo. */
type State = { kind: "code" } | { kind: "comment" } | { kind: "verbatim" } | RawState;
interface RawState {
  kind: "raw";
  quotes: number;
}

const CODE: State = { kind: "code" };
/** Detrás de qué puede empezar un miembro, una sentencia o un elemento de una lista. */
const BOUNDARIES = new Set(["", "{", "}", ";", ",", "(", "[", "]", ":"]);
/** Con qué puede acabar una rama que se pone delante de otra. */
const ENDS = new Set([";", "}", ",", "]"]);
/** Así empieza lo que sigue algo de antes, y no se puede leer suelto. */
const CONTINUES = /^(?:[{=.?:&|+\-*/,)\]<>%^!]|(?:else|catch|finally|where)\b)/;
/** Y así, detrás de `#endif`, lo que continúa la última rama. */
const CONTINUES_AFTER = /^(?:[;{=.?:&|+\-*/,)\]<>%^!]|(?:else|catch|finally|where)\b)/;
/** De cada comienzo se guarda lo justo para reconocer esas palabras. */
const LOOKAHEAD = 8;
const DIRECTIVE = /^#[ \t]*([a-z]*)/;
/** La de `#if` y compañía no lleva nada que pueda cerrar una cadena, salvo en su comentario. */
const CONDITIONAL =
  /^#[ \t]*(?:(?:if|elif)\b(?:[^"'/\r\n]|\/(?!\/))*|(?:else|endif)[ \t]*)(?:\/\/[^\r\n]*)?$/;
const CONFLICT = /^(?:<{7}|>{7}|\|{7})(?: |$)|^={7}$/;

const newBranch = (): Branch => ({
  round: 0,
  square: 0,
  curly: 0,
  first: "",
  last: "",
  hasBrace: false,
  hasNamespace: false,
  isBroken: false,
});

/** ¿Es un trozo completo, que se puede poner delante o detrás de otro igual? */
function isWhole(branch: Branch): boolean {
  const { round, square, curly, first, last } = branch;
  if (branch.isBroken || round !== 0 || square !== 0 || curly !== 0) return false;
  if (first === "") return true;
  // Dos `namespace A;` no caben en un archivo.
  if (branch.hasNamespace && !branch.hasBrace) return false;
  // Un `]` al final solo vale si es de un atributo: `a[0]` puede seguir.
  return !CONTINUES.test(first) && ENDS.has(last) && (last !== "]" || first.startsWith("["));
}

/** Recorre las líneas de código y apunta lo que hay en la rama en la que se está. */
class Lexer {
  readonly root = newBranch();
  readonly blanked: Range[] = [];
  pending: Pending[] = [];

  /** Junta los que esperaban, o marca como rota la rama que los lleva. */
  settle(isContinued: boolean): void {
    for (const { lines, outer } of this.pending) {
      if (isContinued) outer.isBroken = true;
      else for (const line of lines) this.blanked.push(line);
    }
    this.pending = [];
  }

  /** Un signo de código: el de `line` en `at`, o el que cierra una cadena. */
  private count(branch: Branch, char: string, line: string, at: number): void {
    if (this.pending.length > 0) {
      this.settle(CONTINUES_AFTER.test(line.slice(at, at + LOOKAHEAD)));
    }
    if (branch.first === "") branch.first = line.slice(at, at + LOOKAHEAD);
    branch.last = char;
    if (char === "(") branch.round += 1;
    else if (char === ")") branch.round -= 1;
    else if (char === "[") branch.square += 1;
    else if (char === "]") branch.square -= 1;
    else if (char === "{") {
      branch.curly += 1;
      branch.hasBrace = true;
    } else if (char === "}") branch.curly -= 1;
    else if (char === "n" && line.startsWith("namespace", at)) branch.hasNamespace = true;
    if (branch.round < 0 || branch.square < 0 || branch.curly < 0) branch.isBroken = true;
  }

  /** Recorre una línea de código y devuelve cómo acaba. Una sola pasada. */
  read(line: string, state: State, branch: Branch): State {
    let current = state;
    let at = 0;
    while (at < line.length) {
      const char = line[at] as string;
      if (current.kind === "comment") {
        if (char === "*" && line[at + 1] === "/") {
          current = CODE;
          at += 2;
        } else at += 1;
      } else if (current.kind === "verbatim") {
        if (char !== '"') at += 1;
        else if (line[at + 1] === '"') at += 2;
        else {
          current = CODE;
          this.count(branch, '"', line, at);
          at += 1;
        }
      } else if (current.kind === "raw") {
        if (char !== '"') at += 1;
        else {
          const quotes = runOf(line, at, '"');
          if (quotes >= current.quotes) {
            current = CODE;
            this.count(branch, '"', line, at);
          }
          at += quotes;
        }
      } else if (char === "/" && line[at + 1] === "/") break;
      else if (char === "/" && line[at + 1] === "*") {
        current = { kind: "comment" };
        at += 2;
      } else if (char === '"') {
        // `@"…"`, `$@"…"` y `@$"…"`: se mira antes de contar comillas, que `@""""` es una sola.
        const isVerbatim = line[at - 1] === "@" || (line[at - 1] === "$" && line[at - 2] === "@");
        const quotes = isVerbatim ? 1 : runOf(line, at, '"');
        if (isVerbatim) {
          current = { kind: "verbatim" };
          at += 1;
        } else if (quotes >= 3) {
          current = { kind: "raw", quotes };
          at += quotes;
        } else {
          this.count(branch, '"', line, at);
          at = skipQuoted(line, at, line[at - 1] === "$");
        }
      } else if (char === "'") {
        this.count(branch, "'", line, at);
        at = skipQuoted(line, at, false);
      } else {
        if (char !== " " && char !== "\t") this.count(branch, char, line, at);
        at += 1;
      }
    }
    return current;
  }
}

const runOf = (text: string, at: number, char: string): number => {
  let end = at;
  while (text[end] === char) end += 1;
  return end - at;
};

/** Detrás de una cadena o de un carácter, que no pasan de su línea. */
function skipQuoted(line: string, from: number, isInterpolated: boolean): number {
  const quote = line[from];
  /** Cuántas llaves de una `$"…"` hay abiertas: dentro, una comilla abre otra cadena. */
  let depth = 0;
  let at = from + 1;
  while (at < line.length) {
    const char = line[at] as string;
    if (char === "\\") at += 2;
    else if (isInterpolated && (char === "{" || char === "}")) {
      // `{{` y `}}`, fuera de un hueco, son una llave escrita.
      if (depth === 0 && line[at + 1] === char) at += 2;
      else {
        depth += char === "{" ? 1 : -1;
        at += 1;
      }
    } else if (char !== quote) at += 1;
    else if (depth > 0) {
      at += 1;
      while (at < line.length && line[at] !== '"') at += line[at] === "\\" ? 2 : 1;
      at += 1;
    } else break;
  }
  return at + 1;
}

export function directivesOf(source: string): Directives {
  const lines: Range[] = [];
  const conflicts: Range[] = [];
  const open: Group[] = [];
  const lexer = new Lexer();
  let state: State = CODE;
  const hasConflict = source.includes("<<<<<<<");

  for (let start = 0; start < source.length; ) {
    const newline = source.indexOf("\n", start);
    const next = newline < 0 ? source.length : newline + 1;
    let end = newline < 0 ? source.length : newline;
    if (source[end - 1] === "\r") end -= 1;
    let first = start;
    while (source[first] === " " || source[first] === "\t" || source[first] === "\uFEFF")
      first += 1;
    const line = source.slice(first, end);
    const group = open.at(-1);

    if (state.kind === "code" && hasConflict && CONFLICT.test(source.slice(start, end))) {
      conflicts.push({ start, end });
      lexer.blanked.push({ start, end });
      lines.push({ start, end });
    } else if (state.kind === "code" && line.startsWith("#")) {
      const range = { start: first, end };
      lines.push(range);
      const word = DIRECTIVE.exec(line)?.[1];
      const isPlain = CONDITIONAL.test(line);
      if (word === "if") {
        const before = group ? group.branch.last || group.before : lexer.root.last;
        open.push({
          lines: [range],
          branch: newBranch(),
          before,
          first: "",
          hasElse: false,
          isJoinable: isPlain && BOUNDARIES.has(before),
        });
      } else if (group && (word === "else" || word === "elif")) {
        // Lo de fuera lo mira el grupo que los lleva.
        lexer.settle(false);
        group.lines.push(range);
        group.hasElse = true;
        group.isJoinable &&= isPlain && isWhole(group.branch);
        group.first ||= group.branch.first;
        group.branch = newBranch();
      } else if (group && word === "endif") {
        lexer.settle(false);
        open.pop();
        group.lines.push(range);
        const isJoinable = group.isJoinable && isPlain && isWhole(group.branch);
        const outer = open.at(-1)?.branch ?? lexer.root;
        if (!isJoinable) outer.isBroken = true;
        else {
          outer.first ||= group.first || group.branch.first;
          outer.last = group.branch.last || outer.last;
          if (group.hasElse) lexer.pending.push({ lines: group.lines, outer });
        }
      }
    } else {
      state = lexer.read(line, state, group?.branch ?? lexer.root);
    }
    start = next;
  }
  lexer.settle(false);
  const blanked = lexer.blanked.sort((a, b) => a.start - b.start);
  return { lines, blanked, conflicts };
}

/** El mismo código, midiendo lo mismo, con lo que la gramática no debe ver cambiado por espacios. */
export function prepare(source: string): string {
  if (!source.includes("#") && !source.includes("<<<<<<<")) return source;
  const { blanked } = directivesOf(source);
  if (blanked.length === 0) return source;
  const parts: string[] = [];
  let from = 0;
  for (const { start, end } of blanked) {
    parts.push(source.slice(from, start), " ".repeat(end - start));
    from = end;
  }
  parts.push(source.slice(from));
  return parts.join("");
}
