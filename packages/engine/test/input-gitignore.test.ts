// El intérprete de `.gitignore` (R12) y su tope de trabajo (R19).
import { describe, expect, it } from "vitest";
import { createIgnoreWalker } from "../src/input/gitignore";
import { MAX_IGNORE_STEPS } from "../src/input/limits";
import { IGNORE_CASES } from "./gitignore-cases";

function walkerFor(rules: Record<string, string | Uint8Array>) {
  const loads = Object.entries(rules).map(([dir, content]) => {
    const bytes = typeof content === "string" ? Buffer.from(content) : content;
    return [dir, async () => ({ bytes, cost: bytes.length })] as const;
  });
  return createIgnoreWalker(new Map(loads));
}

describe("R12: gitignore", () => {
  it.each(IGNORE_CASES)("$name", async ({ rules, ignored, kept }) => {
    const walker = walkerFor(rules);
    const found: string[] = [];
    for (const file of [...ignored, ...kept].sort()) {
      if (await walker.isIgnored(file)) found.push(file);
    }
    expect(found).toEqual([...ignored].sort());
    expect(walker.exhausted).toBe(false);
  });

  it("no depende del orden en que se preguntan las rutas", async () => {
    const walker = walkerFor({ "": "*.x\n", a: "!*.x\n" });
    expect(await walker.isIgnored("a/1.x")).toBe(false);
    expect(await walker.isIgnored("b/1.x")).toBe(true);
    expect(await walker.isIgnored("a/2.x")).toBe(false);
    expect(await walker.isIgnored("2.x")).toBe(true);
  });
});

describe("R19: gitignore hostil", () => {
  const timed = async (rules: string, paths: string[]) => {
    const walker = walkerFor({ "": rules });
    const started = performance.now();
    let ignored = 0;
    for (const file of paths) if (await walker.isIgnored(file)) ignored += 1;
    return { walker, ignored, time: performance.now() - started };
  };
  const manyPaths = (path: string, n = 5000) => Array.from({ length: n }, (_, i) => `${i}/${path}`);

  it.each([
    ["`**/a/` repetido", `${"**/a/".repeat(2000)}b\n`, `${"a/".repeat(500)}c`],
    ["asteriscos alternos", `${"*a".repeat(50_000)}b\n`, "a".repeat(1000)],
    ["`[[:` repetido", `[${"[:".repeat(200_000)}]\n`, "a"],
    ["`[[:` sin `:]`", `[${"[:".repeat(200_000)}a]\n`, "a"],
    ["`[` sin cerrar", `${"[".repeat(500_000)}\n`, "a"],
    ["miles de reglas", "**/*x*y*z\n".repeat(20_000), `${"xy".repeat(400)}`],
  ])("termina a tiempo con %s", async (_, rules, path) => {
    const { time } = await timed(rules, manyPaths(path, 500));
    expect(time).toBeLessThan(5000);
  });

  // Comparar mil caracteres no puede costar lo mismo que comparar tres.
  it.each([
    ["al principio", `${"a".repeat(1000)}*b\n`],
    ["al final", `b*${"a".repeat(1000)}\n`],
    ["el nombre entero", `${"a".repeat(1003)}b\n`],
    ["en medio", `*b${"a".repeat(500)}*\n`],
  ])("cobra los caracteres que compara: un literal largo %s", async (_, rule) => {
    const paths = Array.from({ length: 2000 }, (_, i) => `${"a".repeat(1000)}${1000 + i}`);
    const { walker, time } = await timed(rule.repeat(1000), paths);
    expect(walker.exhausted).toBe(true);
    expect(time).toBeLessThan(5000);
  });

  it("al agotar los pasos deja de aplicar reglas y lo dice", async () => {
    // `cc` está en la ruta pero detrás de la `b` no: hay que recorrer los estados para saberlo.
    const rules = `fuera\n${`${"*a".repeat(200)}*b*cc\n`.repeat(500)}`;
    const { walker } = await timed(rules, manyPaths(`${"a".repeat(998)}cc`, 400));
    expect(walker.exhausted).toBe(true);
    expect(walker.steps).toBeGreaterThan(MAX_IGNORE_STEPS);
    expect(walker.steps).toBeLessThan(MAX_IGNORE_STEPS * 1.1);
    expect(await walker.isIgnored("fuera")).toBe(false);
  });

  it("cuenta los mismos pasos en cada ejecución", async () => {
    const run = async () => (await timed("**/a/**/b\n*.ts\n", manyPaths("a/a/a/b.ts", 100))).walker;
    const first = await run();
    expect(first.steps).toBeGreaterThan(0);
    expect((await run()).steps).toBe(first.steps);
  });

  it("admite 50.000 reglas y deja de aplicarlas con una más", async () => {
    const rules = (count: number) => `fuera\n${"otra\n".repeat(count - 1)}`;
    const exact = walkerFor({ "": rules(50_000) });
    expect(await exact.isIgnored("fuera")).toBe(true);
    expect(exact.exhausted).toBe(false);

    const over = walkerFor({ "": rules(50_001) });
    expect(await over.isIgnored("fuera")).toBe(false);
    expect(over.exhausted).toBe(true);
  });

  it("deja de leer `.gitignore` al pasar del tope de bytes", async () => {
    let loads = 0;
    const bytes = Buffer.from(`${"#".repeat(1_000_000)}\n`);
    const files = new Map(
      Array.from({ length: 20 }, (_, i) => [
        `d${String(i).padStart(2, "0")}`,
        async () => {
          loads += 1;
          return { bytes, cost: bytes.length };
        },
      ]),
    );
    const walker = createIgnoreWalker(files);
    for (const dir of files.keys()) await walker.isIgnored(`${dir}/a`);
    expect(walker.exhausted).toBe(true);
    expect(loads).toBeLessThanOrEqual(5);
  });
});
