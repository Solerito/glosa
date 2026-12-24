/** Lo que enseña la vista de cobertura, a partir del informe que ya trae el modelo. */
import type { CoverageReason, ProjectModel, SymbolKind } from "@glosa/engine";

export interface ModuleRow {
  path: string;
  documented: number;
  total: number;
  percent: number;
}

export interface MissingRow {
  id: string;
  name: string;
  kind: SymbolKind;
  path: string;
  reasons: CoverageReason[];
}

/** Hacia abajo, y nunca 0 si hay algo documentado. `null`: no hay nada que contar. */
export function percentOf(documented: number, total: number): number | null {
  if (total === 0) return null;
  const floor = Math.floor((documented * 100) / total);
  return documented > 0 ? Math.max(1, floor) : floor;
}

export function coverageRows({ coverage, modules, symbols }: ProjectModel) {
  const paths = new Map(modules.map(({ id, path }) => [id, path]));
  const byId = new Map(symbols.map((symbol) => [symbol.id, symbol]));
  return {
    modules: coverage.byModule.flatMap(({ moduleId, documented, total }): ModuleRow[] => {
      const path = paths.get(moduleId);
      const percent = percentOf(documented, total);
      return path === undefined || percent === null ? [] : [{ path, documented, total, percent }];
    }),
    // Ya vienen de más a menos importante.
    missing: coverage.missing.flatMap(({ symbolId, reasons }): MissingRow[] => {
      const symbol = byId.get(symbolId);
      const path = symbol && paths.get(symbol.moduleId);
      return symbol && path !== undefined
        ? [{ id: symbolId, name: symbol.qualifiedName, kind: symbol.kind, path, reasons }]
        : [];
    }),
  };
}

export type SortKey = "path" | "percent";

export interface Sort {
  key: SortKey;
  descending: boolean;
}

/** A igual porcentaje, por nombre y siempre hacia delante. */
export function sortModules(rows: readonly ModuleRow[], { key, descending }: Sort): ModuleRow[] {
  const byPath = (a: ModuleRow, b: ModuleRow) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  const direction = descending ? -1 : 1;
  return [...rows].sort((a, b) =>
    key === "path"
      ? direction * byPath(a, b)
      : direction * (a.documented / a.total - b.documented / b.total) || byPath(a, b),
  );
}
