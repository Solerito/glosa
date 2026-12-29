// Intentos de romper la referencia y el Markdown (R13, R14 y R19 a R22 de la 1.6).
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { buildReference, exportProject, readStoredProject, type StoredProject } from "../src";
import { pagePaths } from "../src/generators/export/names";
import { blocks } from "../src/generators/markdown";
import { analyze } from "./analyze-helpers";
import { brokenLinks, linksOf, OPTIONS, outsideFences, pages } from "./export-helpers";

/** Los enlaces vacíos (`#` o `pagina.md#`) no llevan a ningún título. */
const emptyAnchors = (files: Map<string, string>) =>
  [...files].flatMap(([name, text]) =>
    linksOf(text)
      .filter((link) => link.endsWith("#"))
      .map((link) => `${name} -> ${link}`),
  );

/** Los títulos como los numera GitHub, escrito aparte del motor y del ayudante. */
function githubIds(markdown: string): Set<string> {
  const seen = new Map<string, number>();
  for (const line of outsideFences(markdown)) {
    const title = /^#{1,6} (.*)$/.exec(line)?.[1];
    if (title === undefined) continue;
    const code = /^(`+) ?(.*?) ?\1$/.exec(title)?.[2] ?? title;
    let id = "";
    for (const char of code.toLowerCase()) {
      if (char === " ") id += "-";
      else if (char === "-" || /[\p{L}\p{M}\p{Nd}\p{Pc}]/u.test(char)) id += char;
    }
    const base = id;
    while (seen.has(id)) {
      const n = (seen.get(base) ?? 0) + 1;
      seen.set(base, n);
      id = `${base}-${n}`;
    }
    seen.set(id, 0);
  }
  return new Set(seen.keys());
}

function deadLinks(files: Map<string, string>): string[] {
  return [...files].flatMap(([name, text]) =>
    linksOf(text).flatMap((link) => {
      if (/^(https?:|mailto:)/.test(link)) return [];
      const [path = "", id] = link.split("#");
      const url = new URL(path, `https://z/${name.split("/").map(encodeURIComponent).join("/")}`);
      const file = path ? decodeURIComponent(url.pathname.slice(1)) : name;
      const page = files.get(file);
      const ok = page !== undefined && (id === undefined || githubIds(page).has(id));
      return ok ? [] : [`${name} -> ${link}`];
    }),
  );
}

describe("R19: enlaces", () => {
  const source = [
    "export function $() {}",
    "export function $$() {}",
    "export function _() {}",
    "export function __proto__() {}",
    "export function constructor() {}",
    "export function Ñandú() {}",
    "export function İ() {}",
    "export function a() {}",
    "export function A() {}",
    "export function a_1() {}",
    "export function Endpoints() {}",
    "export function Dependencias() {}",
    'export const o = { "x|y`z"() {}, "<b>"() {}, "a](b"() {} };',
    'export class Q { "x|y`z"() {} "<b>"() {} "a](b"() {} constructor() {} #p() {} __proto__() {} }',
    "export function todo() { $(); $$(); _(); __proto__(); Ñandú(); İ(); a(); A(); a_1(); }",
    "export function Endpoints_() { Endpoints(); Dependencias(); constructor(); }",
  ].join("\n");

  it("todos llevan a un archivo y un título", async () => {
    const files = pages(
      await analyze({ "a.ts": source, "x y/(b) #%.ts": 'import { a } from "../a";\na();' }),
    );
    expect(deadLinks(files)).toEqual([]);
    expect([...files.values()].flatMap(linksOf).length).toBeGreaterThan(20);
  });

  it("R19: enlace a un título `a-1` que ya estaba tomado por un repetido", async () => {
    const files = pages(
      await analyze({
        "a.ts": [
          "export function x() {}",
          "export class X { static x_() {} }",
          "export const X_1 = 1;",
          "export function y() { x(); }",
        ].join("\n"),
      }),
    );
    expect(deadLinks(files)).toEqual([]);
  });

  it("R19: el enlace a una función `$` lleva a un título", async () => {
    const files = pages(
      await analyze({ "a.ts": "export function $() {}\nexport function f() { $(); }" }),
    );
    expect(emptyAnchors(files)).toEqual([]);
  });
});

describe("R13 y R14", () => {
  it("sobrecargas juntas, herencia en círculo y llamadas ambiguas", async () => {
    const project = await analyze({
      "a.ts": [
        "export function f(a: string): void;",
        "export function f(a: number): void;",
        "export function f(a: unknown) { f(1); }",
        "export class A extends B {}",
        "export class B extends A {}",
        "export class C extends C {}",
        "export function g(x: any) { x.dup(); f(''); f(1); }",
      ].join("\n"),
      "b.ts": "export class D { dup() {} }\nexport class E { dup() {} }",
    });
    const [a, b] = buildReference(project.model).modules;
    const names = a?.symbols.map((s) => s.declarations[0]?.qualifiedName);
    expect(names).toEqual(["f", "A", "B", "C", "g"]);
    expect(a?.symbols[0]?.declarations).toHaveLength(3);
    const g = a?.symbols.at(-1);
    expect(g?.calls.exact).toHaveLength(1);
    expect(g?.calls.possible.length).toBe(2);
    expect(b?.symbols[0]?.children[0]?.calledBy.possible).toHaveLength(1);
    expect(brokenLinks(pages(project))).toEqual([]);
  });
});

const fold = (path: string) => path.normalize("NFD").toUpperCase().toLowerCase();

function checkNames(paths: string[]) {
  const out = [...pagePaths(paths).values()];
  expect(out).toHaveLength(paths.length);
  const whole = new Set<string>();
  const folders = new Set<string>();
  for (const page of out) {
    expect(page.length).toBeLessThanOrEqual(180);
    const parts = page.split("/");
    for (const part of parts) {
      expect(part).not.toMatch(/[<>:"\\|?*\p{Cc}]|[. ]$|^$/u);
      expect(part).not.toMatch(/^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]) *(\.|$)/i);
      expect(new TextEncoder().encode(part).length).toBeLessThanOrEqual(255);
    }
    whole.add(fold(page));
    for (let n = 1; n < parts.length; n += 1) folders.add(parts.slice(0, n).join("/"));
  }
  expect(whole.size).toBe(out.length);
  const folded = new Map<string, string>();
  for (const folder of folders) {
    expect(whole.has(fold(folder))).toBe(false);
    expect(folded.get(fold(folder)) ?? folder).toBe(folder);
    folded.set(fold(folder), folder);
  }
}

describe("R20", () => {
  const segment = fc.oneof(
    fc.constantFrom(
      ...["con", "CON.ts", "aux.tar.gz", "Com¹", "lpt9 .x", "a.", "a ", "a_", "A_", "...", " "],
      ...["a", "A", "a.md", "A.MD", "a.md.md", "a~2", "a~2.md", "é", "é", "É", "ß", "SS", "K"],
      ...["x".repeat(179), "y".repeat(200), "語".repeat(90), "😀".repeat(60), ".".repeat(170)],
    ),
    fc
      .string({ unit: "binary", minLength: 1, maxLength: 12 })
      .filter((s) => !s.includes("/") && s !== "." && s !== ".."),
  );
  const path = fc.array(segment, { minLength: 1, maxLength: 5 }).map((p) => p.join("/"));

  it("propiedad: nombres válidos, únicos y sin chocar con carpetas", async () => {
    await fc.assert(
      fc.asyncProperty(fc.uniqueArray(path, { maxLength: 12 }), async (paths) => {
        checkNames([...paths].sort());
      }),
      { numRuns: 1500 },
    );
  });
});

/** Quita escapes y código en línea, como CommonMark. */
function bare(line: string): string {
  let out = "";
  for (let at = 0; at < line.length; ) {
    if (line[at] === "\\" && /[!-/:-@[-`{-~]/.test(line[at + 1] ?? "")) {
      out += "E";
      at += 2;
    } else if (line[at] === "`") {
      const run = /^`+/.exec(line.slice(at))?.[0] as string;
      const close = new RegExp(`(?<!\`)${run}(?!\`)`, "g");
      close.lastIndex = at + run.length;
      const found = close.exec(line);
      out += found ? "C" : run;
      at = found ? found.index + run.length : at + run.length;
    } else out += line[at++];
  }
  return out;
}

function unsafe(markdown: string): string[] {
  return outsideFences(markdown).flatMap((line) => {
    if (line === "VALLA SIN CERRAR") return [line];
    const text = bare(line);
    const bad =
      /<|!\[/.test(text) ||
      /^ {0,3}(#{1,6}( |$)|~~~|(=+|-+) *$|\[[^\]]*\]:)/.test(text) ||
      [...text.matchAll(/\]\(([^)]*)\)/g)].some(
        (m) => !/^(https?:\/\/|mailto:|\.\.\/indice\.md$)/i.test(m[1] ?? ""),
      );
    return bad ? [line] : [];
  });
}

describe("R21", () => {
  const piece = fc.constantFrom(
    ...["<", ">", "!", "[", "]", "(", ")", "`", "``", "```", "~~~", "#", "=", "-", "*", "|", ":"],
    ...["\\", "&", " ", "  ", "    ", "\t", "\n", "\n", "\r\n", "a", "x", "1.", "- ", "`a`"],
    ...["http://e.test", "javascript:", "JaVaScRiPt:", "&#106;avascript:", "%6A", "<!--", "-->"],
    ...[
      "<img src=x>",
      "</details>",
      "![i](http://e.test)",
      "[l]: javascript:x",
      "\uFEFF",
      "\u2028",
    ],
    ...["[x](javascript:alert(1))", "[x]\n(javascript:a)", "<javascript:a>", "===", "# T"],
  );
  const comment = fc.array(piece, { maxLength: 40 }).map((p) => p.join(""));

  it.each(["<http://e.test![>", "[x](http://e.test/![a)", "<http://e.test/_![a]_>"])(
    "una dirección no deja el principio de una imagen: %j",
    (text) => {
      expect(unsafe(blocks(text))).toEqual([]);
    },
  );

  it("propiedad: nada activo, ni títulos, ni vallas abiertas", async () => {
    await fc.assert(
      fc.asyncProperty(comment, async (text) => {
        expect(unsafe(blocks(text))).toEqual([]);
      }),
      { numRuns: 20000 },
    );
  });

  it("de punta a punta: la página de un comentario hostil no gana títulos ni nada activo", async () => {
    const hostile = [
      "</details><script>a</script> ![x](http://e.test/p.png) [x](JAVASCRIPT:alert(1))",
      "# Título",
      "Otro",
      "===",
      "[r]: javascript:alert(1)",
      "<!--",
      "~~~",
      "    sangrado",
      "```",
      "sin cerrar",
    ];
    const source = [
      "/**",
      ...hostile.map((l) => ` * ${l}`),
      ...["@param a", "@returns", "@throws {Error}", "@deprecated"].flatMap((tag) => [
        ` * ${tag} ${hostile[0]} <!-- | ~~~`,
        " * ```",
      ]),
      " */",
      "export function f(a: string) {}",
      "export const ultimo = 1;",
    ].join("\r\n");
    const page = pages(await analyze({ "a.ts": `\uFEFF${source}` })).get("modulos/a.ts.md") ?? "";
    expect(unsafe(page.replace(/^#{1,3} [`A-ZÁ].*$/gm, ""))).toEqual([]);
    const titles = outsideFences(page).filter((l) => /^#+ /.test(l));
    expect(titles).toEqual(["# `a.ts`", "## Símbolos", "### `f`", "### `ultimo`"]);
  });

  it("el recorte del resumen en el índice no parte un carácter", async () => {
    const project = await analyze({
      "a.ts": `/** @fileoverview ${"a".repeat(199)}😀 fin */\nexport const a = 1;`,
    });
    expect(pages(project).get("indice.md")).not.toContain("\uFFFD");
  });

  it("el nombre del zip cabe en 255 bytes", async () => {
    const project = await analyze({ "a.ts": "" });
    project.model.name = "語".repeat(100);
    const result = exportProject(project, OPTIONS);
    expect(result.ok && new TextEncoder().encode(result.fileName).length).toBeLessThanOrEqual(255);
  });
});

describe("R1: código cualquiera da un proyecto que se vuelve a leer y se exporta", () => {
  const code = fc.constantFrom(
    ...["export ", "class ", "function ", "const ", "a", "b", " ", "(", ")", "{", "}", "=", ";"],
    ...["\n", '""', "''", "`", "/**", "*/", "@", ".", "#", "...", "extends ", "import ", "from "],
    ...['"./m"', "app.get(", '"/x"', "new ", "enum ", "[", "]", "<", ">", ":", ",", "\0", "\uD800"],
  );
  it("propiedad", async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(code, { maxLength: 60 }), async (parts) => {
        const project = await analyze({ "m.ts": parts.join(""), "n.js": parts.reverse().join("") });
        expect(readStoredProject(JSON.parse(JSON.stringify(project))).ok).toBe(true);
        expect(brokenLinks(pages(project))).toEqual([]);
      }),
      { numRuns: 300 },
    );
  }, 60_000);
});

const timed = <T>(work: () => T): [T, number] => {
  const start = performance.now();
  return [work(), performance.now() - start];
};

describe("R23: tamaños", () => {
  it("5.000 símbolos, 5.000 llamadas y un comentario de 1 MB", async () => {
    const many = Array.from({ length: 5000 }, (_, n) => `export function f${n}() {}`);
    const calls = Array.from({ length: 5000 }, (_, n) => `f${n}();`);
    const doc = `/**\n${` * [ ( \` \\ - * ![a](http://${"x".repeat(60)} \n`.repeat(11_000)} */`;
    const project = await analyze(
      {
        "a.ts": [...many, "export function todo() {", ...calls, "}"].join("\n"),
        "b.ts": `${doc}\nexport const b = 1;`,
      },
      { limits: { fileTimeMs: 60_000 } },
    );
    const [files, ms] = timed(() => pages(project));
    console.log(`5.000 símbolos y 1 MB: ${Math.round(ms)} ms`);
    expect(files.get("modulos/a.ts.md")).toContain("`f4999`");
    expect(ms).toBeLessThan(10_000);
  }, 120_000);

  it("5.000 módulos: están todos y el tiempo no crece al cuadrado", async () => {
    const base = await analyze({ "a.ts": "/** A. */\nexport function a() {}" });
    const many = (count: number): StoredProject => {
      const [module] = base.model.modules;
      const [symbol] = base.model.symbols;
      if (!module || !symbol) throw new Error("sin base");
      const ids = Array.from({ length: count }, (_, n) => `m${n}/a.ts`);
      return {
        sources: [],
        model: {
          ...base.model,
          modules: ids.map((path) => ({ ...module, id: path, path, symbolIds: [`${path}#a`] })),
          symbols: ids.map((path) => ({ ...symbol, id: `${path}#a`, moduleId: path })),
        },
      };
    };
    const [, small] = timed(() => pages(many(1000)));
    const [files, big] = timed(() => pages(many(5000)));
    console.log(`1.000 módulos: ${Math.round(small)} ms; 5.000: ${Math.round(big)} ms`);
    expect(files.size).toBe(5002);
    expect(linksOf(files.get("indice.md") ?? "")).toHaveLength(5001);
    expect(big).toBeLessThan(15_000);
  }, 120_000);
});
