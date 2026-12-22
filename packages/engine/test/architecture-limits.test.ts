// Límites del detector de dependencias prohibidas.
import { describe, expect, it } from "vitest";
import { findViolations } from "./architecture";

const names = (source: string) => findViolations(source).map((violation) => violation.name);

describe("findViolations: entradas límite", () => {
  it.each(["", "`sin cerrar fetch(", "/* sin cerrar fetch(", '"'])(
    "no falla ni avisa con %j",
    (source) => {
      expect(findViolations(source)).toEqual([]);
    },
  );

  it("cuenta las líneas con BOM y CRLF", () => {
    const source = '\uFEFFimport r from "react";\r\n// fetch\r\nfetch(u);\r\n';
    expect(findViolations(source)).toEqual([
      { kind: "import", name: "react", line: 1 },
      { kind: "global", name: "fetch", line: 3 },
    ]);
  });

  it("ve el código dentro de plantillas anidadas y no su texto", () => {
    const source = [
      "const t = `a $",
      "{`b $",
      "{fetch(u)} c`} d`; const s = `$",
      "{ {a:1}.a } window`;",
    ].join("");
    expect(names(source)).toEqual(["fetch"]);
  });

  it("no confunde los atributos de importación", () => {
    const source = 'import d from "./a.json" with { type: "json" };\nfetch(d);';
    expect(findViolations(source)).toEqual([{ kind: "global", name: "fetch", line: 2 }]);
  });

  it.each(["/ ", "(/x", "=/", '"', "'a\n", "{", "}", "`", "`$" + "{", "/*", "\\"])(
    "tarda poco con 1 MB de %j",
    (unit) => {
      const source = unit.repeat(Math.ceil((1 << 20) / unit.length));
      const start = performance.now();
      findViolations(source);
      expect(performance.now() - start).toBeLessThan(2000);
    },
  );
});

describe("findViolations: división tomada por expresión regular", () => {
  it.each([
    'const r = a! / 2; await fetch("u"); const s = r / b;',
    'const r = i++ / 2; await fetch("u"); const s = r / b;',
    'const r = stats.new / total; await fetch("u"); const s = r / b;',
  ])("no oculta el fetch de %j", (source) => {
    expect(names(source)).toEqual(["fetch"]);
  });

  it.each([
    "const half = width! / 2; // no usar fetch aquí",
    "const half = i++ / 2; // no usar fetch aquí",
    "const ratio = stats.of / total; // no usar fetch aquí",
  ])("no lee el comentario de %j como código", (source) => {
    expect(findViolations(source)).toEqual([]);
  });
});

describe("findViolations: directivas que anulan la barrera del compilador", () => {
  it.each([
    '/// <reference types="node" />',
    '/// <reference lib="dom" />',
    '/// <reference types="react" />',
  ])("detecta %j", (source) => {
    expect(findViolations(source)).not.toEqual([]);
  });
});
