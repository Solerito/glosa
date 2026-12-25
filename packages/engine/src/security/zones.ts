// Si un punto del texto está dentro de una cadena o de un comentario. Las cadenas se siguen línea a
// línea, que es lo que vale también en prosa; de un comentario de bloque, una cadena de tres comillas
// o una plantilla se arrastra lo que queda abierto. No conoce ningún lenguaje: ante la duda, dice
// que es texto.

export interface Zone {
  /** La comilla de la cadena abierta en esa línea, y dónde está; `null` si no hay ninguna. */
  quote: string | null;
  openedAt: number;
  /** Comentario, o cadena de varias líneas. */
  isProse: boolean;
}

/** La letra que puede ir pegada a la comilla que abre: `b"…"`, `rf'…'`, `u"…"`. */
const PREFIX = /^[rRbBuUfF]$/;
const WORD = /[\p{L}\p{N}]/u;

/** `don't` y `12"` no abren una cadena. */
function opens(text: string, at: number): boolean {
  const before = text.charAt(at - 1);
  if (!WORD.test(before)) return true;
  if (!PREFIX.test(before)) return false;
  const first = text.charAt(at - 2);
  return !WORD.test(first) || (PREFIX.test(first) && !WORD.test(text.charAt(at - 3)));
}

interface State {
  quote: string | null;
  openedAt: number;
  comment: boolean;
  /** Lo que cierra lo abierto de varias líneas: el fin de comentario, tres comillas o un acento. */
  block: string | null;
}

/** Sigue el texto hacia delante. Pedir un punto anterior vuelve al principio de su línea. */
export function zonesOf(text: string): (at: number) => Zone {
  let state: State = { quote: null, openedAt: -1, comment: false, block: null };
  let position = 0;
  let lineStart = 0;
  let atLineStart: State = { ...state };

  const step = () => {
    const char = text.charAt(position);
    if (char === "\n") {
      // Una plantilla que no se cierra en su línea sigue abierta en la siguiente.
      const isTemplate = state.quote === "`" && !state.comment;
      const block = state.block ?? (isTemplate ? "`" : null);
      state = { quote: null, openedAt: -1, comment: false, block };
      position += 1;
      lineStart = position;
      atLineStart = { ...state };
      return;
    }
    if (state.block !== null && text.startsWith(state.block, position)) {
      position += state.block.length;
      state.block = null;
      return;
    }
    if (state.quote !== null) {
      if (char === "\\") position += text.charAt(position + 1) === "\n" ? 1 : 2;
      else {
        if (char === state.quote) state.quote = null;
        position += 1;
      }
      return;
    }
    if (char === '"' || char === "'") {
      if (text.startsWith(char.repeat(3), position)) {
        if (state.block === null) state.block = char.repeat(3);
        position += 3;
        return;
      }
    }
    if ((char === '"' || char === "'" || char === "`") && opens(text, position)) {
      state.quote = char;
      state.openedAt = position;
    } else if (state.block === null) {
      const pair = text.slice(position, position + 2);
      const isSpaced = position === 0 || /[\s;]/.test(text.charAt(position - 1));
      if (pair === "/*") state.block = "*/";
      else if (isSpaced && (pair === "//" || char === "#")) state.comment = true;
    }
    position += 1;
  };

  return (at) => {
    if (at < position) {
      if (at < lineStart) {
        // Solo pasa al volver atrás varias líneas: se empieza de nuevo.
        position = 0;
        lineStart = 0;
        state = { quote: null, openedAt: -1, comment: false, block: null };
      } else {
        position = lineStart;
        state = { ...atLineStart };
      }
    }
    while (position < at && position < text.length) step();
    return {
      quote: state.quote,
      openedAt: state.openedAt,
      isProse: state.quote !== null || state.comment || state.block !== null,
    };
  };
}
