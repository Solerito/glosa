// Una parte suelta del Markdown, para copiarla (R4 de la 1.12): la página de un módulo o el trozo de
// un símbolo, con los mismos enlaces que en el zip. No importa `fflate`: lo carga la página.
import type { FilePath, ProjectModel, SymbolId } from "../../model/project";
import { buildReference, type Reference } from "../reference/build";
import { type PagePlan, renderModule, renderSymbol } from "./module-page";
import { preparePages } from "./prepare";

export type MarkdownSection = { module: FilePath } | { symbol: SymbolId };

function index(reference: Reference) {
  const { plans, targets } = preparePages(reference);
  const modules = new Map<FilePath, PagePlan>();
  /** De cada símbolo que sale en el zip, su página y su puesto en ella. */
  const symbols = new Map<SymbolId, { plan: PagePlan; at: number }>();
  for (const plan of plans) {
    modules.set(plan.module.path, plan);
    plan.entries.forEach(({ symbol }, at) => {
      for (const { id } of symbol.declarations) symbols.set(id, { plan, at });
    });
  }
  return { targets, modules, symbols };
}

/** Prepara los enlaces una vez por proyecto, en la primera llamada; cada una escribe una parte. */
export function createSectionRenderer(
  model: ProjectModel,
  reference?: Reference,
): (section: MarkdownSection) => string | null {
  let prepared: ReturnType<typeof index> | null = null;
  return (section) => {
    prepared ??= index(reference ?? buildReference(model));
    const { targets, modules, symbols } = prepared;
    if ("module" in section) {
      const plan = modules.get(section.module);
      return plan ? renderModule(plan, model.origin, targets) : null;
    }
    const found = symbols.get(section.symbol);
    return found ? renderSymbol(found.plan, found.at, model.origin, targets) : null;
  };
}
