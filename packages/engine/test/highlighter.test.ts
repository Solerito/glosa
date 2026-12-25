import * as fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import { Language, Parser, Query } from "web-tree-sitter";
import {
  createCodeParser,
  createHighlighter,
  GrammarLoadError,
  HighlightQueryError,
  type HighlightResult,
} from "../src";
import { highlightHost, highlightRequest, queries } from "./highlight-host";
import { grammarBytes } from "./node-host";

type Done = Extract<HighlightResult, { status: "done" }>;

const highlighter = createHighlighter(highlightHost);

async function run(grammar: string, source: string, extra = {}): Promise<Done> {
  const result = await highlighter.highlight(highlightRequest(grammar, source, extra));
  if (result.status !== "done") throw new Error(`estado inesperado: ${result.status}`);
  return result;
}

/** Cada trozo como `texto¦nombre`: se lee y se escribe a mano. */
async function pieces(grammar: string, source: string): Promise<string[]> {
  const { tokens } = await run(grammar, source);
  return tokens.map(({ start, end, name }) => `${source.slice(start, end)}¦${name}`);
}

describe("por gramática", () => {
  it("typescript: comentario, constante, número y operadores", async () => {
    expect(await pieces("typescript", "const MAX = 10; // tope")).toEqual([
      "const¦keyword",
      "MAX¦constant",
      "=¦operator",
      "10¦number",
      ";¦punctuation.delimiter",
      "// tope¦comment",
    ]);
  });

  it("typescript: la cadena de plantilla se parte alrededor de lo que lleva dentro", async () => {
    // biome-ignore lint/suspicious/noTemplateCurlyInString: es el código que se resalta.
    expect(await pieces("typescript", "const s: string = `a ${b} c`;")).toEqual([
      "const¦keyword",
      "s¦variable",
      "string¦type.builtin",
      "=¦operator",
      "`a ¦string",
      "${¦punctuation.special",
      "b¦variable",
      "}¦punctuation.special",
      " c`¦string",
      ";¦punctuation.delimiter",
    ]);
  });

  it("javascript: `#match?`, `#eq?` e `#is-not? local`, y gana la última que casa", async () => {
    const source = "function f(x) { return require(console.log(x, MAX_SIZE, new Foo())); }";
    expect(await pieces("javascript", source)).toEqual([
      "function¦keyword",
      "f¦function",
      "(¦punctuation.bracket",
      "x¦variable.parameter",
      ")¦punctuation.bracket",
      "{¦punctuation.bracket",
      "return¦keyword",
      "require¦function.builtin",
      "(¦punctuation.bracket",
      "console¦variable.builtin",
      ".¦punctuation.delimiter",
      "log¦function.method",
      "(¦punctuation.bracket",
      "x¦variable",
      ",¦punctuation.delimiter",
      "MAX_SIZE¦constant",
      ",¦punctuation.delimiter",
      "new¦keyword",
      "Foo¦constructor",
      "(¦punctuation.bracket",
      ")¦punctuation.bracket",
      ")¦punctuation.bracket",
      ")¦punctuation.bracket",
      ";¦punctuation.delimiter",
      "}¦punctuation.bracket",
    ]);
  });

  it("tsx: las etiquetas y los atributos de JSX ganan a los nombres genéricos", async () => {
    expect(await pieces("tsx", 'const v = <div id="a">hi</div>;')).toEqual([
      "const¦keyword",
      "v¦variable",
      "=¦operator",
      "<¦punctuation.bracket",
      "div¦tag",
      "id¦attribute",
      "=¦operator",
      '"a"¦string',
      ">¦punctuation.bracket",
      "</¦punctuation.bracket",
      "div¦tag",
      ">¦punctuation.bracket",
      ";¦punctuation.delimiter",
    ]);
  });

  it("python: la interpolación parte la cadena y la llamada interna gana", async () => {
    const source = 'def load(path):\n    return f"{len(path)}"  # n';
    expect(await pieces("python", source)).toEqual([
      "def¦keyword",
      "load¦function",
      "path¦variable",
      "return¦keyword",
      'f"¦string',
      "{¦punctuation.special",
      "len¦function.builtin",
      "(¦embedded",
      "path¦variable",
      ")¦embedded",
      "}¦punctuation.special",
      '"¦string',
      "# n¦comment",
    ]);
  });

  it("csharp: tipos, método, parámetro y número", async () => {
    const source = "public class Cart { int Total(string id) => 1; }";
    expect(await pieces("csharp", source)).toEqual([
      "public¦keyword",
      "class¦keyword",
      "Cart¦type",
      "{¦punctuation.bracket",
      "int¦type.builtin",
      "Total¦function",
      "(¦punctuation.bracket",
      "string¦type.builtin",
      "id¦variable.parameter",
      ")¦punctuation.bracket",
      "=>¦operator",
      "1¦number",
      ";¦punctuation.delimiter",
      "}¦punctuation.bracket",
    ]);
  });

  it("las posiciones son de la cadena de JavaScript, con emojis delante", async () => {
    const source = '\ufeffconst a = "😀👩‍👩‍👧"; // ñ 𝔘';
    const found = await pieces("typescript", source);
    expect(found).toContain('"😀👩‍👩‍👧"¦string');
    expect(found).toContain("// ñ 𝔘¦comment");
  });

  it("un texto vacío no da trozos", async () => {
    for (const grammar of queries.keys()) {
      expect(await run(grammar, "")).toEqual({ status: "done", tokens: [], isPartial: false });
    }
  });
});

describe("maxTokens", () => {
  const source = "const a = 1;";

  it("corta en `maxTokens` y lo dice", async () => {
    const all = await run("typescript", source);
    expect(all.tokens).toHaveLength(5);
    expect(await run("typescript", source, { maxTokens: 5 })).toEqual(all);
    expect(await run("typescript", source, { maxTokens: 3 })).toEqual({
      status: "done",
      tokens: all.tokens.slice(0, 3),
      isPartial: true,
    });
  });

  it.each([0, -1, Number.NaN])("con %s no devuelve ninguno", async (maxTokens) => {
    const result = await run("typescript", source, { maxTokens });
    expect(result).toEqual({ status: "done", tokens: [], isPartial: true });
  });
});

it("si se descartan coincidencias por el tope, lo dice", async () => {
  const source = `${"`${".repeat(2000)}a${"}`".repeat(2000)}`;
  expect((await run("tsx", source)).isPartial).toBe(true);
});

describe("tiempo y cancelación", () => {
  const source = "const a = 1;\n".repeat(2000);

  it("con la señal activa no carga nada", async () => {
    const loadHighlights = vi.fn(highlightHost.loadHighlights);
    const fresh = createHighlighter({ ...highlightHost, loadHighlights });
    const request = highlightRequest("typescript", source, { signal: { aborted: true } });
    expect(await fresh.highlight(request)).toEqual({ status: "cancelled" });
    expect(loadHighlights).not.toHaveBeenCalled();
  });

  it.each([-1, Number.NaN])("con `timeLimitMs` %s se corta", async (timeLimitMs) => {
    const request = highlightRequest("typescript", source, { timeLimitMs });
    expect(await highlighter.highlight(request)).toEqual({ status: "timeout" });
  });

  /** Hace `change` justo al empezar la consulta y apunta lo que responde su aviso de progreso. */
  function duringQuery(change: () => void): boolean[] {
    const answers: boolean[] = [];
    const original = Query.prototype.matches;
    vi.spyOn(Query.prototype, "matches").mockImplementationOnce(function (
      this: Query,
      node,
      options,
    ) {
      change();
      return original.call(this, node, {
        ...options,
        progressCallback: (state) => {
          const answer = Boolean(options?.progressCallback?.(state));
          answers.push(answer);
          return answer;
        },
      });
    });
    return answers;
  }

  it("el tiempo cuenta también la consulta, y el aviso de progreso la corta", async () => {
    let time = 0;
    const answers = duringQuery(() => {
      time = 100;
    });
    const request = highlightRequest("typescript", source, { timeLimitMs: 50, now: () => time });
    expect(await highlighter.highlight(request)).toEqual({ status: "timeout" });
    expect(answers).toEqual([true]);
  });

  it("cancelar durante la consulta la corta", async () => {
    const signal = { aborted: false };
    const answers = duringQuery(() => {
      signal.aborted = true;
    });
    const request = highlightRequest("typescript", source, { signal });
    expect(await highlighter.highlight(request)).toEqual({ status: "cancelled" });
    expect(answers).toEqual([true]);
  });

  it("si el reloj lanza durante la consulta, sale su error y todo sigue sano", async () => {
    let broken = false;
    duringQuery(() => {
      broken = true;
    });
    const error = new Error("reloj roto");
    const now = () => {
      if (broken) throw error;
      return 0;
    };
    const request = highlightRequest("typescript", source, { now });
    await expect(highlighter.highlight(request)).rejects.toBe(error);
    expect((await run("typescript", "let a;")).tokens.length).toBeGreaterThan(0);
  });
});

describe("carga y consultas", () => {
  it("comparte la gramática con el parser del mismo host y pide cada consulta una vez", async () => {
    const loadGrammar = vi.fn(highlightHost.loadGrammar);
    const loadHighlights = vi.fn(highlightHost.loadHighlights);
    const host = { ...highlightHost, loadGrammar, loadHighlights };
    const parser = createCodeParser(host);
    const own = createHighlighter(host);
    const request = highlightRequest("python", "a = 1");
    await Promise.all([own.highlight(request), own.highlight(request)]);
    await parser.parse(request, () => true);
    await own.highlight(request);
    expect(loadGrammar).toHaveBeenCalledTimes(1);
    expect(loadHighlights).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["mal escrita", "(identifier"],
    ["con un nodo que no existe", "(nodo_inventado) @x"],
    ["con un predicado mal usado", '((identifier) @x (#match? "a"))'],
    ["vacía", "  \n"],
  ])("una consulta %s rechaza con `HighlightQueryError`", async (_, text) => {
    const loadHighlights = vi.fn(async (id: string) =>
      id === "python" ? text : highlightHost.loadHighlights(id),
    );
    const host = { ...highlightHost, loadHighlights };
    const own = createHighlighter(host);
    const request = highlightRequest("python", "a = 1");
    for (let i = 0; i < 2; i++) {
      await expect(own.highlight(request)).rejects.toThrow(HighlightQueryError);
    }
    expect(loadHighlights).toHaveBeenCalledTimes(1);
    const parsed = await createCodeParser(host).parse(request, () => true);
    expect(parsed).toEqual({ status: "parsed", value: true });
    const other = await own.highlight(highlightRequest("javascript", "let a;"));
    expect(other.status).toBe("done");
  });

  it("una página en vez de la consulta no se guarda: se vuelve a pedir", async () => {
    const loadHighlights = vi
      .fn(highlightHost.loadHighlights)
      .mockResolvedValueOnce("\n<!doctype html><p>portal de la red</p>");
    const own = createHighlighter({ ...highlightHost, loadHighlights });
    const request = highlightRequest("python", "a = 1");
    await expect(own.highlight(request)).rejects.toThrow(HighlightQueryError);
    expect((await own.highlight(request)).status).toBe("done");
    expect(loadHighlights).toHaveBeenCalledTimes(2);
  });

  it("si el host no da la consulta, lo dice y se puede reintentar", async () => {
    const cause = new Error("sin red");
    const loadHighlights = vi.fn(highlightHost.loadHighlights).mockRejectedValueOnce(cause);
    const own = createHighlighter({ ...highlightHost, loadHighlights });
    const request = highlightRequest("python", "a = 1");
    await expect(own.highlight(request)).rejects.toMatchObject({
      name: "HighlightQueryError",
      grammarId: "python",
      cause,
    });
    expect((await own.highlight(request)).status).toBe("done");
  });

  it("una gramática que no carga rechaza con `GrammarLoadError`", async () => {
    const request = highlightRequest("cobol", "a");
    await expect(highlighter.highlight(request)).rejects.toThrow(GrammarLoadError);
  });
});

const FRAGMENTS = [
  "const a = 1;",
  "function f(x) {",
  "}",
  "`t ${",
  '"',
  "// 😀\n",
  "/*",
  "class Foo<T> {",
  "<div a={b}>",
  "def g(y):\n    ",
  'f"{y!r:>{w}}"',
  "@dec\n",
  'var s = $"a {b} c";',
  "#if X\n",
  "👩‍👩‍👧",
  "𝔘",
  "\n",
  " ",
  "(",
  ")",
];

const sources = fc
  .array(fc.oneof(fc.constantFrom(...FRAGMENTS), fc.string({ unit: "grapheme", maxLength: 8 })), {
    maxLength: 40,
  })
  .map((parts) => parts.join(""));

/** La referencia lenta: pinta cada captura, primero las grandes y, a igual rango, por patrón. */
function paintSlowly(parser: Parser, query: Query, source: string): (string | null)[] {
  const tree = parser.parse(source);
  if (!tree) throw new Error("sin árbol");
  const painted = new Array<string | null>(source.length).fill(null);
  const captures = query
    .matches(tree.rootNode)
    .flatMap((match) =>
      match.captures.map(({ name, node }) => ({
        name,
        start: node.startIndex,
        end: node.endIndex,
        pattern: match.patternIndex,
      })),
    )
    .sort((a, b) => b.end - b.start - (a.end - a.start) || a.pattern - b.pattern);
  for (const { name, start, end } of captures) painted.fill(name, start, end);
  tree.delete();
  return painted;
}

describe("propiedad", () => {
  it.each([...queries.keys()])(
    "%s: ordenados, sin solaparse, dentro del texto y como la referencia lenta",
    async (grammar) => {
      await run(grammar, "");
      const language = await Language.load(grammarBytes(grammar));
      const parser = new Parser().setLanguage(language);
      const query = new Query(language, queries.get(grammar) as string);

      await fc.assert(
        fc.asyncProperty(sources, async (source) => {
          const { tokens, isPartial } = await run(grammar, source);
          expect(isPartial).toBe(false);
          const painted = new Array<string | null>(source.length).fill(null);
          let previous = 0;
          for (const { start, end, name } of tokens) {
            expect(start).toBeGreaterThanOrEqual(previous);
            expect(end).toBeGreaterThan(start);
            expect(end).toBeLessThanOrEqual(source.length);
            // Ningún extremo parte un par sustituto.
            for (const at of [start, end]) {
              expect(source.slice(at - 1, at + 1)).not.toMatch(/^[\ud800-\udbff][\udc00-\udfff]$/);
            }
            painted.fill(name, start, end);
            previous = end;
          }
          expect(painted).toEqual(paintSlowly(parser, query, source));
        }),
        { numRuns: 150 },
      );
      query.delete();
      parser.delete();
    },
  );
});
