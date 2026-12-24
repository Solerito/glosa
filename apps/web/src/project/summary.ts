/** Lo que enseña el resumen, a partir del modelo. */
import type { Diagnostic, LanguageId, ProjectModel } from "@glosa/engine";
import { percentOf } from "./coverage";

export interface DiagnosticGroup {
  code: Diagnostic["code"];
  /** `params.limit`, solo en `limit-reached`. */
  limit: string | null;
  items: { path: string | null; detail: string }[];
}

export function groupDiagnostics(diagnostics: readonly Diagnostic[]): DiagnosticGroup[] {
  const groups = new Map<string, DiagnosticGroup>();
  for (const { code, params, at } of diagnostics) {
    const limit = code === "limit-reached" ? String(params.limit) : null;
    const key = `${code} ${limit}`;
    let group = groups.get(key);
    if (!group) {
      group = { code, limit, items: [] };
      groups.set(key, group);
    }
    const path = at?.path ?? (typeof params.path === "string" ? params.path : null);
    const detail = Object.entries(params)
      .filter(([name, value]) => name !== "path" && name !== "limit" && typeof value === "string")
      .map(([, value]) => value)
      .join(", ");
    if (path !== null || detail !== "") group.items.push({ path, detail });
  }
  return [...groups.values()];
}

export function summarizeModel(model: ProjectModel) {
  const languages = new Map<LanguageId, number>();
  let others = 0;
  for (const { status, role, language } of model.files) {
    if (status.kind !== "analyzed" && status.kind !== "partial") continue;
    if (role === "source" && language) languages.set(language, (languages.get(language) ?? 0) + 1);
    else others += 1;
  }

  const { documented, total } = model.coverage;
  return {
    languages: [...languages].sort((a, b) => b[1] - a[1]),
    others,
    symbols: model.symbols.length,
    endpoints: model.endpoints.length,
    relations: model.relations.length,
    /** `null`: no hay nada público que documentar. */
    documentedPercent: percentOf(documented, total),
    documented,
    public: total,
    truncated: model.diagnostics.some(({ params }) => params.limit === "total-time"),
    groups: groupDiagnostics(model.diagnostics),
  };
}
