/** Lo que enseña el resumen, a partir del modelo. */
import type { Diagnostic, LanguageId, ProjectModel } from "@glosa/engine";
import { unreadNotice } from "../texts/es-project";
import { percentOf } from "./coverage";
import { symbolKey } from "./docs";

export interface DiagnosticGroup {
  code: Diagnostic["code"];
  /** `params.limit`, solo en `limit-reached`. */
  limit: string | null;
  items: { path: string | null; detail: string }[];
  /** En `grammar-unavailable`, los lenguajes de los archivos afectados. */
  languages?: LanguageId[];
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

/** Los lenguajes de los archivos que han fallado porque no cargó su gramática. */
function withoutGrammar(model: ProjectModel): LanguageId[] {
  const found = new Set<LanguageId>();
  for (const { status, language } of model.files) {
    if (status.kind === "failed" && status.reason === "grammar-unavailable" && language) {
      found.add(language);
    }
  }
  return [...found];
}

/**
 * `null`: el código se ha podido leer, al menos en parte, o no había ninguno que fallara. Las
 * pruebas solo cuentan como leídas si no ha fallado nada que no lo sea. Si no, los lenguajes cuya
 * gramática no cargó, que pueden ser ninguno.
 */
export function unreadCode(model: ProjectModel): LanguageId[] | null {
  let codeFailed = false;
  let testFailed = false;
  let testRead = false;
  for (const { role, status, isTest } of model.files) {
    if (role !== "source") continue;
    if (status.kind === "analyzed" || status.kind === "partial") {
      if (!isTest) return null;
      testRead = true;
    } else if (status.kind === "failed") {
      if (isTest) testFailed = true;
      else codeFailed = true;
    }
  }
  return codeFailed || (testFailed && !testRead) ? withoutGrammar(model) : null;
}

/** El aviso de que el código no se ha leído, o `null`. */
export function unreadText(model: ProjectModel): string | null {
  const languages = unreadCode(model);
  if (!languages) return null;
  const testsRead = model.files.some(
    ({ role, isTest, status }) =>
      role === "source" && isTest && (status.kind === "analyzed" || status.kind === "partial"),
  );
  return unreadNotice(languages, testsRead);
}

/** Los archivos de código que no se han podido leer. */
export const unreadFiles = ({ files }: ProjectModel) =>
  files.filter(({ role, status }) => role === "source" && status.kind === "failed").length;

export const isTruncated = ({ diagnostics }: ProjectModel) =>
  diagnostics.some(({ params }) => params.limit === "total-time");

export function summarizeModel(model: ProjectModel) {
  const languages = new Map<LanguageId, number>();
  let others = 0;
  for (const { status, role, language } of model.files) {
    if (status.kind !== "analyzed" && status.kind !== "partial") continue;
    if (role === "source" && language) languages.set(language, (languages.get(language) ?? 0) + 1);
    else others += 1;
  }

  const { documented, total } = model.coverage;
  const groups = groupDiagnostics(model.diagnostics);
  for (const group of groups) {
    if (group.code === "grammar-unavailable") group.languages = withoutGrammar(model);
  }

  return {
    unread: unreadText(model),
    languages: [...languages].sort((a, b) => b[1] - a[1]),
    others,
    symbols: new Set(model.symbols.map(symbolKey)).size,
    endpoints: model.endpoints.length,
    relations: model.relations.length,
    /** `null`: no hay nada público que documentar. */
    documentedPercent: percentOf(documented, total),
    documented,
    public: total,
    truncated: isTruncated(model),
    groups,
  };
}
