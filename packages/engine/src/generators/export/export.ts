// De un proyecto a un `.zip` de Markdown (R16 a R22 de la 1.6). El mismo proyecto da los mismos bytes.
import type { ExportOptions, StoredProject } from "../../model/output";
import { buildReference } from "../reference/build";
import { renderModule } from "./module-page";
import { zipName } from "./names";
import { coveragePage, endpointsPage, indexPage } from "./overview-pages";
import { preparePages } from "./prepare";
import { type ExportProgress, zipPages } from "./zip";

export type ExportResult =
  | { ok: true; fileName: string; mimeType: string; bytes: Uint8Array }
  | { ok: false; reason: "unsupported-format" };

/**
 * La fecha de todos los archivos del zip. En hora local porque así la escribe `fflate`: con las
 * mismas cifras, los mismos bytes en cualquier zona.
 */
const DATE = new Date(2000, 0, 1, 12);

export function exportProject(
  project: StoredProject,
  options: ExportOptions,
  onProgress?: (progress: ExportProgress) => void,
): ExportResult {
  if (options.format !== "markdown") return { ok: false, reason: "unsupported-format" };
  const { model } = project;
  const reference = buildReference(model);
  const withReference = options.include.reference;

  const { plans, targets } = preparePages(withReference ? reference : { modules: [] });

  const extra: [string, () => string][] = [];
  const { readme } = options;
  if (readme !== null) extra.push(["README.md", () => readme]);
  if (withReference && model.endpoints.length > 0) {
    extra.push(["endpoints.md", () => endpointsPage(model, targets)]);
  }
  extra.push(["cobertura.md", () => coveragePage(model, targets)]);
  const names = extra.map(([name]) => name);
  const files: [string, () => string][] = [
    ["indice.md", () => indexPage(model.name, reference, targets, names)],
    ...extra,
    ...plans.map((plan): [string, () => string] => [
      plan.file,
      () => renderModule(plan, model.origin, targets),
    ]),
  ];

  const bytes = zipPages(files, DATE, onProgress);
  return { ok: true, fileName: zipName(model.name), mimeType: "application/zip", bytes };
}
