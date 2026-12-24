// Un proyecto grande sin analizarlo: un módulo analizado, copiado tantas veces como haga falta.
import { moduleId, type Span, type StoredProject, symbolId } from "../src";
import { analyze } from "./analyze-helpers";

const TEMPLATE = [
  "/** @fileoverview Carro de la compra con sus líneas. */",
  "/** Un carro. */",
  "export class Cart {",
  "  /**",
  "   * Añade una línea.",
  "   * @param name - El nombre del producto.",
  "   * @param amount - Cuántos.",
  "   * @returns El total.",
  "   * @throws {RangeError} Si no hay ninguno.",
  "   */",
  '  add(name: string, amount = 1): number { if (amount < 1) throw new RangeError("a"); return this.total(); }',
  "  total(): number { return 0; }",
  "  clear() { this.total(); }",
  "}",
  "/** Crea un carro. */",
  "export function createCart(): Cart { return new Cart(); }",
  "export function emptyCart(cart: Cart) { cart.clear(); return createCart(); }",
  "export const LIMIT = 10;",
].join("\n");

const NOWHERE: Span = {
  startLine: 1,
  startColumn: 1,
  endLine: 1,
  endColumn: 1,
  startOffset: 0,
  endOffset: 0,
};

/** `count` módulos iguales, cada uno con 7 símbolos y que importa el anterior. */
export async function largeProject(count: number): Promise<StoredProject> {
  const { model } = await analyze({ "a.ts": TEMPLATE });
  const [template] = model.modules;
  if (!template) throw new Error("sin módulo");
  const result: StoredProject = {
    model: {
      ...model,
      name: "grande",
      modules: [],
      symbols: [],
      relations: [],
      coverage: { ...model.coverage, byModule: [], missing: [] },
    },
    sources: [],
  };
  const paths = Array.from({ length: count }, (_, i) => `src/c${i % 50}/cart${i}.ts`);
  const [byModule] = model.coverage.byModule;

  for (const [i, path] of paths.entries()) {
    const id = moduleId(path);
    const ids = new Map<string, string>([[template.id, id]]);
    for (const symbol of model.symbols) ids.set(symbol.id, symbolId(path, symbol.qualifiedName, 0));
    const own = (old: string) => ids.get(old) as string;

    result.model.modules.push({ ...template, id, path, symbolIds: template.symbolIds.map(own) });
    for (const symbol of model.symbols) {
      result.model.symbols.push({
        ...symbol,
        id: own(symbol.id),
        moduleId: id,
        parentId: symbol.parentId === null ? null : own(symbol.parentId),
      });
    }
    for (const relation of model.relations) {
      result.model.relations.push({
        ...relation,
        from: own(relation.from),
        targets: relation.targets.map((target) =>
          target.kind === "external" ? target : { ...target, id: own(target.id) },
        ),
      });
    }
    const previous = paths[i - 1];
    if (previous !== undefined) {
      result.model.relations.push({
        kind: "imports",
        from: id,
        targets: [{ kind: "module", id: moduleId(previous) }],
        confidence: "exact",
        at: { path, span: template.doc?.span ?? NOWHERE },
      });
    }
    if (byModule) result.model.coverage.byModule.push({ ...byModule, moduleId: id });
    for (const missing of model.coverage.missing) {
      result.model.coverage.missing.push({ ...missing, symbolId: own(missing.symbolId) });
    }
  }
  result.model.coverage.total *= count;
  result.model.coverage.documented *= count;
  return result;
}
