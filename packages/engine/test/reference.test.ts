// `buildReference`: R13 a R15 de la 1.6.
import { describe, expect, it } from "vitest";
import { buildReference, type ReferenceLink, type ReferenceSymbol } from "../src";
import { analyze, fixtureFiles } from "./analyze-helpers";

const names = (symbols: ReferenceSymbol[]) =>
  symbols.map((symbol) => symbol.declarations[0]?.qualifiedName);
const linked = (links: ReferenceLink[]) =>
  links.map((link) => (link.kind === "module" ? link.path : link.name));

describe("buildReference", () => {
  it("R13: módulos con imports en los dos sentidos y endpoints", async () => {
    const { model } = await analyze(fixtureFiles("ts-api"));
    const { modules } = buildReference(model);
    expect(modules.map(({ path }) => path)).toEqual(
      model.modules.map(({ path }) => path).sort((a, b) => (a < b ? -1 : 1)),
    );
    const users = modules.find(({ path }) => path === "express/routes/users.ts");
    expect(linked(users?.imports ?? [])).toContain("express/controllers/users.ts");
    expect(linked(users?.importedBy ?? [])).toContain("express/routes/index.ts");
    expect(users?.endpoints.length).toBeGreaterThan(0);
    expect(users?.endpoints.some(({ handler }) => handler !== null)).toBe(true);
  });

  it("R13: los exportados primero, cada grupo en orden y las sobrecargas juntas", async () => {
    const source = [
      "function hidden() {}",
      "export function over(a: string): void;",
      "function other() {}",
      "export function over(a: number): void;",
      "export function over(a: unknown) {}",
      "export class C {",
      "  private b() {}",
      "  a() {}",
      "}",
    ].join("\n");
    const [module] = buildReference((await analyze({ "a.ts": source })).model).modules;
    expect(names(module?.symbols ?? [])).toEqual(["over", "C", "hidden", "other"]);
    expect(module?.symbols[0]?.declarations).toHaveLength(3);
    expect(names(module?.symbols[1]?.children ?? [])).toEqual(["C.a", "C.b"]);
  });

  it("R14: herencia y llamadas en los dos sentidos, con las posibles aparte", async () => {
    const { model } = await analyze(fixtureFiles("ts-workspace"));
    const all: ReferenceSymbol[] = buildReference(model).modules.flatMap(({ symbols }) => symbols);
    for (const symbol of all) all.push(...symbol.children);
    const find = (name: string) =>
      all.find((symbol) => symbol.declarations[0]?.qualifiedName === name);
    expect(linked(find("OrderRepository")?.inherits ?? [])).not.toEqual([]);
    const base = find("OrderRepository")?.inherits.find((link) => link.kind === "symbol");
    expect(linked(find((base as { name: string }).name)?.inheritedBy ?? [])).toContain(
      "OrderRepository",
    );
    expect(all.some(({ calls }) => calls.exact.length > 0)).toBe(true);
    expect(all.some(({ calledBy }) => calledBy.exact.length > 0)).toBe(true);
    for (const { calls, calledBy } of all) {
      for (const link of [...calls.exact, ...calledBy.exact]) expect(link.confidence).toBe("exact");
      for (const link of [...calls.possible, ...calledBy.possible]) {
        expect(link.confidence).not.toBe("exact");
      }
    }
  });

  it("R15: un @fileoverview solo es la descripción del módulo", async () => {
    const source = "/** @fileoverview Precios y descuentos. */\n\nexport const a = 1;\n";
    const [module] = buildReference((await analyze({ "a.ts": source })).model).modules;
    expect(module?.doc?.summary).toBe("Precios y descuentos.");
  });
});
