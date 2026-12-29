// Si un `nombre: valor` de un texto suelto es de un archivo de configuración. De ello depende que un
// valor sin comillas se lea como una clave: en el código es un identificador o un tipo. Lo es salvo
// que haya una señal clara de código, porque lo que rodea una línea de YAML puede ser casi cualquier
// cosa. Recorre cada línea una sola vez.

/** Con lo que acaba una línea de código que sigue en otras. */
const OPEN_END = /[{(,;]$/;
/** Un único `;` o `,` al final. */
const ONE_SIGN = /[^{(,;][,;]$/;
const OPENS = /[{(]$/;
/** Empieza un bloque de Markdown o un documento de YAML: lo de antes no cuenta. */
const BOUNDARY = /^(?:```|~~~|---)/;
/** Lo que tiene dentro tipos y campos, no valores: una clase, una función o su documentación. */
const CODE_BLOCK =
  /^(?:(?:(?:export|public|abstract|data)[ \t]{1,4}){0,3}class[ \t]|(?:async[ \t]{1,4})?def[ \t])/;
/** En una documentación, lo que sigue a estas palabras pueden ser nombres de tipos. */
const DOC_SECTION = /^(?:Args|Arguments|Parameters|Params|Attributes|Keyword Args):?$/;
/** El nombre de un tipo, como `HmacSecret`. */
const TYPE_NAME = /^(?:[A-Z][a-z0-9]{0,40}){1,8}$/;
const BRACKETS = /[{}()]/;
/** Una cadena, que se quita, o un comentario, que corta la línea. */
const QUOTED_OR_COMMENT =
  /"(?:\\.|[^"\\\n]){0,300}"|'[^'\n]{0,300}'|`[^`\n]{0,300}`|(?<![^ \t])(?:#|\/\/)[\s\S]*$/g;
/** Con lo que empieza todo lo que halla `QUOTED_OR_COMMENT`. */
const MAY_QUOTE = /["'`#/]/;
const BLANKS = /[ \t\uFEFF]{0,200}/y;

interface Parent {
  indent: number;
  isCode: boolean;
  isSection: boolean;
}

/**
 * Devuelve si `value`, en la línea de `at`, puede ser el de un ajuste. Con `isTrailed`, si lo sería
 * una línea acabada en un único `;` o `,`. Se pide hacia delante.
 */
export function settingLines(
  text: string,
): (at: number, value: string, isTrailed?: boolean) => boolean {
  const parents: Parent[] = [];
  let position = 0;
  let depth = 0;
  let afterComma = false;
  let isSetting = false;
  let isTrailedSetting = false;
  let isSection = false;

  const read = (end: number) => {
    BLANKS.lastIndex = position;
    BLANKS.exec(text);
    const from = Math.min(BLANKS.lastIndex, end);
    const indent = from - position;
    const line = text.slice(from, end);
    // Una línea en blanco o solo con un comentario no cambia nada.
    if (line.trim() === "" || line.startsWith("#") || line.startsWith("//")) return;
    if (BOUNDARY.test(line)) {
      parents.length = 0;
      depth = 0;
      afterComma = false;
      return;
    }
    // Sin comillas, `#` ni `/` no hay nada que quitar.
    const unquoted = MAY_QUOTE.test(line)
      ? line.replace(QUOTED_OR_COMMENT, (found) => (/^[#/]/.test(found) ? "" : '""'))
      : line;
    const bare = unquoted.trimEnd();
    while ((parents.at(-1)?.indent ?? -1) >= indent) parents.pop();
    const parent = parents.at(-1);

    // Los paréntesis y las llaves que cierra y no abre ella misma.
    let open = 0;
    let closed = 0;
    if (BRACKETS.test(bare)) {
      for (const char of bare) {
        if (char === "{" || char === "(") open += 1;
        else if (char === "}" || char === ")") {
          if (open > 0) open -= 1;
          else closed += 1;
        }
      }
    }
    depth = Math.max(0, depth - closed);
    const isAlone = depth === 0 && !afterComma && !parent?.isCode;
    isSetting = isAlone && !OPEN_END.test(bare);
    isTrailedSetting = isAlone && ONE_SIGN.test(bare);
    isSection = parent?.isSection ?? false;
    // Solo abre un bloque lo que acaba la línea: `:(` en una frase no lo hace a media línea.
    if (OPENS.test(bare)) depth += 1;
    afterComma = bare.endsWith(",");
    parents.push({ indent, isCode: CODE_BLOCK.test(line), isSection: DOC_SECTION.test(bare) });
  };

  return (at, value, isTrailed = false) => {
    while (position <= at && position < text.length) {
      const newline = text.indexOf("\n", position);
      const end = newline < 0 ? text.length : newline;
      read(end);
      position = end + 1;
    }
    const isOne = isTrailed ? isTrailedSetting : isSetting;
    return isOne && !(isSection && TYPE_NAME.test(value));
  };
}
