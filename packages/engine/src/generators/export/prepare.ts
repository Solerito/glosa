// Lo que hay que saber de todas las páginas antes de escribir una: dónde va cada una y sus títulos,
// para que los enlaces entre ellas lleguen. Lo comparten el zip y el copiar de una parte.
import type { FilePath, SymbolId } from "../../model/project";
import type { Reference } from "../reference/build";
import type { Target, Targets } from "./links";
import { type PagePlan, planModule } from "./module-page";
import { pagePaths } from "./names";

export function preparePages({ modules }: Reference): { plans: PagePlan[]; targets: Targets } {
  const moduleTargets = new Map<FilePath, Target>();
  const symbolTargets = new Map<SymbolId, Target>();
  const paths = pagePaths(modules.map(({ path }) => path));
  const plans = modules.map((module) => planModule(module, paths.get(module.path) as string));
  for (const { module, file, entries } of plans) {
    moduleTargets.set(module.path, { file, anchor: null });
    for (const { symbol, anchor } of entries) {
      const target = { file, anchor, ...(symbol.title && { title: symbol.title }) };
      for (const { id } of symbol.declarations) symbolTargets.set(id, target);
    }
  }
  return { plans, targets: { modules: moduleTargets, symbols: symbolTargets } };
}
