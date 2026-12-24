// `createSectionRenderer`: R4 de la 1.12.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  buildReference,
  createSectionRenderer,
  type ProjectModel,
  type StoredProject,
  type SymbolNode,
} from "../src";
import { analyze, fixtureFiles, fixtureProjects } from "./analyze-helpers";
import { outsideFences, pages } from "./export-helpers";

const SHAPES = [
  "/** @fileoverview Figuras. */",
  "export namespace Outer {",
  "  export namespace A { export namespace B { export namespace C { export namespace D {",
  "    export namespace E {",
  "      /** La más honda. */",
  "      export class Deep {",
  "        /** Primero. */",
  "        first() {}",
  "        second() {}",
  "      }",
  "      export const after = 1;",
  "    }",
  "  } } } }",
  "}",
  "/** Un carro. */",
  "export class Cart {",
  "  private hidden = 1;",
  "  #secret() {}",
  "  /** Añade. */",
  "  add(item: string): void;",
  "  /** Añade varios. */",
  "  add(items: string[]): void;",
  "  add(x: unknown): void {}",
  "  static add() {}",
  "  private total() {}",
  "}",
  "export interface Box {}",
  "export const Box = 1;",
  "export function $() {}",
  "export function ñandú(a: string): void;",
  "export function ñandú(a: number): void;",
  "export function ñandú(a: unknown) {}",
  "class Cart$ {}",
].join("\n");

const OTHER = "export class Cart {\n  add() {}\n}\nexport const after = 2;\n";

const project = () => analyze({ "shapes.ts": SHAPES, "other/cart.ts": OTHER });

const isPrivate = (symbol: SymbolNode) =>
  symbol.visibility === "private" && symbol.parentId !== null;

const headings = (markdown: string) =>
  outsideFences(markdown).filter((line) => /^#{1,6} /.test(line));

const pageOf = (files: Map<string, string>, { modules }: ProjectModel, symbol: SymbolNode) => {
  const module = modules.find(({ id }) => id === symbol.moduleId);
  return files.get(`modulos/${module?.path}.md`) as string;
};

/** El símbolo, sus sobrecargas y todo lo que cuelga de ellas. */
function group({ symbols }: ProjectModel, symbol: SymbolNode): SymbolNode[] {
  const same = (a: SymbolNode, b: SymbolNode) =>
    a.moduleId === b.moduleId &&
    a.qualifiedName === b.qualifiedName &&
    a.kind === b.kind &&
    a.modifiers.includes("static") === b.modifiers.includes("static");
  return symbols.filter((other) => same(other, symbol));
}

/** Cuántos títulos le tocan: el suyo y el de cada descendiente que no sea privado. */
function expectedHeadings(model: ProjectModel, symbol: SymbolNode): number {
  const ids = new Set(group(model, symbol).map(({ id }) => id));
  const names = new Set<string>();
  const walk = (parents: Set<string>) => {
    const children = model.symbols.filter(
      (child) => child.parentId !== null && parents.has(child.parentId) && !isPrivate(child),
    );
    for (const child of children) {
      names.add(JSON.stringify([child.qualifiedName, child.kind, child.modifiers]));
    }
    if (children.length > 0) walk(new Set(children.map(({ id }) => id)));
  };
  walk(ids);
  return 1 + names.size;
}

function check(stored: StoredProject): number {
  const render = createSectionRenderer(stored.model);
  const files = pages(stored);
  let written = 0;
  for (const module of stored.model.modules) {
    expect(render({ module: module.path })).toBe(files.get(`modulos/${module.path}.md`));
  }
  for (const symbol of stored.model.symbols) {
    const section = render({ symbol: symbol.id });
    if (section === null) continue;
    written += 1;
    const page = pageOf(files, stored.model, symbol);
    expect(page).toContain(section);
    expect(section.startsWith("#")).toBe(true);
    expect(section.endsWith("\n")).toBe(true);
    expect(section.endsWith("\n\n")).toBe(false);
    // Entero: detrás viene otro título o nada.
    const rest = page.slice(page.indexOf(section) + section.length);
    expect(rest === "" || rest.startsWith("\n#")).toBe(true);
  }
  return written;
}

describe("createSectionRenderer", () => {
  it("de un módulo da su página del zip, y de cada símbolo, un trozo entero de ella", async () => {
    const stored = await project();
    expect(check(stored)).toBeGreaterThan(20);
  });

  it("lo mismo con los fixtures", async () => {
    for (const name of fixtureProjects().filter((n) => n.startsWith("ts") || n.startsWith("js"))) {
      expect(check(await analyze(fixtureFiles(name)))).toBeGreaterThan(0);
    }
  });

  it("lleva los miembros de sus descendientes, también donde el nivel del título se topa", async () => {
    const stored = await project();
    const render = createSectionRenderer(stored.model);
    for (const symbol of stored.model.symbols.filter((s) => !isPrivate(s))) {
      const section = render({ symbol: symbol.id }) as string;
      expect([symbol.id, headings(section).length]).toEqual([
        symbol.id,
        expectedHeadings(stored.model, symbol),
      ]);
    }
    const deep = stored.model.symbols.find(({ name }) => name === "Deep") as SymbolNode;
    const section = render({ symbol: deep.id }) as string;
    expect(headings(section).map((line) => line.replace(/^#+ /, ""))).toEqual([
      "`Outer.A.B.C.D.E.Deep`",
      "`Outer.A.B.C.D.E.Deep.first`",
      "`Outer.A.B.C.D.E.Deep.second`",
    ]);
  });

  it("vale el id de cualquiera de las sobrecargas", async () => {
    const stored = await project();
    const render = createSectionRenderer(stored.model);
    const overloads = stored.model.symbols.filter(({ name }) => name === "ñandú");
    expect(overloads.length).toBeGreaterThan(1);
    const sections = overloads.map(({ id }) => render({ symbol: id }));
    expect(sections[0]).toContain("ñandú(a: number)");
    expect(new Set(sections).size).toBe(1);
  });

  it("de un miembro privado, de lo que no existe y de un módulo que no está, null", async () => {
    const stored = await project();
    const render = createSectionRenderer(stored.model);
    const hidden = stored.model.symbols.filter(isPrivate);
    expect(hidden.length).toBeGreaterThan(0);
    for (const { id } of hidden) expect(render({ symbol: id })).toBeNull();
    expect(render({ symbol: "s:shapes.ts#nada~0" })).toBeNull();
    expect(render({ module: "nada.ts" })).toBeNull();
    for (const name of ["__proto__", "constructor", "toString"]) {
      expect(render({ symbol: name })).toBeNull();
      expect(render({ module: name })).toBeNull();
    }
  });

  it("no mira el proyecto hasta la primera llamada", async () => {
    const stored = await project();
    let reads = 0;
    const watched = new Proxy(stored.model, {
      get(target, key, receiver) {
        reads += 1;
        return Reflect.get(target, key, receiver);
      },
    });
    const render = createSectionRenderer(watched);
    expect(reads).toBe(0);
    render({ module: "shapes.ts" });
    expect(reads).toBeGreaterThan(0);
  });

  it("con la referencia ya hecha da lo mismo", async () => {
    const stored = await project();
    const reference = buildReference(stored.model);
    const own = createSectionRenderer(stored.model);
    const given = createSectionRenderer(stored.model, reference);
    for (const { id } of stored.model.symbols) {
      expect(given({ symbol: id })).toBe(own({ symbol: id }));
    }
  });

  it("su archivo, y lo que importa, no traen fflate", () => {
    const start = new URL("../src/generators/export/section.ts", import.meta.url);
    const seen = new Set<string>();
    const pending = [start];
    for (let url = pending.pop(); url; url = pending.pop()) {
      if (seen.has(url.href)) continue;
      seen.add(url.href);
      const source = readFileSync(fileURLToPath(url), "utf8");
      // Los `import type` desaparecen al compilar.
      for (const found of source.matchAll(/^(?:import|export)(?! type\b)[^;]*?from "([^"]+)";/gm)) {
        const specifier = found[1] as string;
        expect(specifier.startsWith(".")).toBe(true);
        pending.push(new URL(`${specifier}.ts`, url));
      }
    }
    expect(seen.size).toBeGreaterThan(5);
  });
});
