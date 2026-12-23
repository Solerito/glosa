// Archivos de 1 MB que un recorrido cuadrático no puede pagar (R22).
export const MB = 1_048_576;

export const nested = (levels: number, inner = "") =>
  `${"namespace n{".repeat(levels)}${inner}${"}".repeat(levels)}`;

/** Repite `unit` hasta llenar lo que queda de 1 MB. */
const fill = (unit: (i: number) => string, budget = MB) => {
  const parts: string[] = [];
  for (let i = 0, size = 0; ; i += 1) {
    const part = unit(i);
    size += part.length;
    if (size > budget) return parts.join("");
    parts.push(part);
  }
};
const around = (open: string, unit: (i: number) => string, close: string) =>
  `${open}${fill(unit, MB - open.length - close.length)}${close}`;

export const HOSTILE: [string, string, string][] = [
  ["llaves", "a.ts", "{".repeat(MB)],
  ["namespace anidados", "a.ts", nested(Math.floor(MB / 13))],
  [
    "32 namespace con 1 MB dentro",
    "a.ts",
    nested(
      32,
      fill((i) => `function f${i}(){}`, MB - 500),
    ),
  ],
  ["miembros de enum", "a.ts", around("enum E{", (i) => `a${i},`, "}")],
  ["un patrón con miles de nombres", "a.ts", around("const {", (i) => `a${i},`, "}=x")],
  ["miles de declaradores", "a.ts", around("export let ", (i) => `a${i},`, "z")],
  [
    "un patrón dentro de un módulo de nombre enorme",
    "a.ts",
    `declare module '${"~".repeat(200_000)}' { const {${fill((i) => `a${i},`, 400_000)}z}: T }`,
  ],
  ["miles de parámetros", "a.js", around("function f(", () => "a,", "){}")],
  [
    "un tipo de JSDoc enorme para miles de parámetros",
    "a.js",
    around(`/** @param {${"T".repeat(MB / 2)}} a */\nfunction f(`, () => "a,", "){}"),
  ],
  ["miles de `@param`", "a.js", around("/**\n", () => " * @param a\n", "*/\nfunction f(){}")],
  ["miles de líneas en blanco", "a.js", around("/**", () => "\n", "x*/\nfunction f(){}")],
  [
    "decoradores y comentarios en un miembro",
    "a.ts",
    around("class A{", () => "@a /** */ ", "m(){}}"),
  ],
  ["miles de miembros decorados", "a.ts", around("class A{", (i) => `@a /**/ m${i}(){}`, "}")],
  ["miles de comentarios", "a.ts", fill(() => "/** x */\n")],
  ["miles de miembros", "a.ts", around("class A{", (i) => `m${i}(){}`, "}")],
  ["miles de `export`", "a.ts", around("const aaaaaaaa=1;export{", () => "aaaaaaaa,", "}")],
  ["miles de nombres exportados", "a.ts", around("const a=1;export{", (i) => `a as b${i},`, "}")],
  ["asignaciones encadenadas", "a.js", around("", () => "exports.a=", "1")],
  ["funciones sin cerrar", "a.ts", fill(() => "export function a(){\n")],
  ["un patrón anidado", "a.ts", `const ${"{a:".repeat(MB / 8)}b${"}".repeat(MB / 8)}=x`],
  ["paréntesis", "a.ts", `const a=${"(".repeat(MB / 4)}1${")".repeat(MB / 4)}`],
  ["marcas de conflicto", "a.ts", fill(() => "<<<<<<< a\n=======\n")],
  [
    "un import enorme reexportado con miles de nombres",
    "a.ts",
    around(`import a from "${"x".repeat(MB / 2)}";export{`, (i) => `a as b${i},`, "}"),
  ],
  [
    "miles de símbolos y miles de parámetros juntos",
    "a.ts",
    // La función va primero: si no, se queda fuera por el tope de símbolos.
    around(`function f(`, () => "a,", `){};const {${"a,".repeat(10_000)}}=x`),
  ],
  // De la 1.4: llamadas, ámbitos, complejidad e imports.
  ["miles de llamadas distintas", "a.ts", fill((i) => `f${i}();`)],
  ["llamadas anidadas", "a.ts", `${"f(".repeat(MB / 3)}${")".repeat(MB / 3)}`],
  ["llamadas encadenadas", "a.ts", `a${".b()".repeat(MB / 4 - 1)}`],
  ["un receptor enorme", "a.ts", `a${".b".repeat(MB / 2 - 4)}()`],
  ["un receptor enorme en muchas llamadas", "a.ts", fill(() => `${"a.".repeat(500)}f();`)],
  [
    "bloques anidados con llamadas dentro",
    "a.ts",
    `${"{let a;".repeat(50_000)}${"a();b();".repeat(50_000)}${"}".repeat(50_000)}`,
  ],
  ["flechas anidadas", "a.ts", `const f=${"a=>".repeat(MB / 3 - 10)}a()`],
  ["clases anidadas", "a.ts", `x=${"class{m(){return ".repeat(30_000)}1${"}}".repeat(30_000)}`],
  ["miles de `throw`", "a.ts", around("function f(){", () => "throw 1;", "}")],
  ["miles de `if`", "a.ts", around("function f(){", () => "if(a)", ";}")],
  ["operadores encadenados", "a.ts", around("const f=()=>", () => "a&&", "a")],
  ["miles de `try`", "a.ts", `${"try{".repeat(45_000)}${"}catch(e){throw e}".repeat(45_000)}`],
  ["miles de imports", "a.ts", fill((i) => `import a${i} from "./a${i}";`)],
  ["miles de `require`", "a.js", fill((i) => `const a${i}=require("a");`)],
  ["miles de nombres importados", "a.ts", around("import {", (i) => `a${i},`, '} from "a"')],
  ["etiquetas de JSX anidadas", "a.tsx", `x=${"<A>".repeat(100_000)}${"</A>".repeat(100_000)}`],
  [
    "una lista de `implements` enorme",
    "a.ts",
    around("class A implements ", (i) => `I${i},`, "Z{}"),
  ],
];
