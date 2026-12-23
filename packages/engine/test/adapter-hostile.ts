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
];
