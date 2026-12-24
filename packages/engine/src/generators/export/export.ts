// De un proyecto a un `.zip` de Markdown (R16 a R22 de la 1.6). El mismo proyecto da los mismos bytes.
import { strToU8, zipSync } from "fflate";
import type { ExportOptions, StoredProject } from "../../model/output";
import type { FilePath, SymbolId } from "../../model/project";
import { buildReference } from "../reference/build";
import type { Target } from "./links";
import { planModule, renderModule } from "./module-page";
import { cut, pagePaths } from "./names";
import { coveragePage, endpointsPage, indexPage } from "./overview-pages";

export type ExportResult =
  | { ok: true; fileName: string; mimeType: string; bytes: Uint8Array }
  | { ok: false; reason: "unsupported-format" };

/**
 * La fecha de todos los archivos del zip. En hora local porque así la escribe `fflate`: con las
 * mismas cifras, los mismos bytes en cualquier zona.
 */
const DATE = new Date(2000, 0, 1, 12);

function zipName(name: string): string {
  // Por caracteres y por bytes: un nombre de archivo no puede pasar de 255.
  const safe = cut(name.replace(/[<>:"/\\|?*]|\p{Cc}|\p{Cf}|\p{Cs}/gu, "_"), 100);
  return `${safe || "proyecto"}-docs.zip`;
}

export function exportProject(project: StoredProject, options: ExportOptions): ExportResult {
  if (options.format !== "markdown") return { ok: false, reason: "unsupported-format" };
  const { model } = project;
  const reference = buildReference(model);
  const withReference = options.include.reference;

  const modules = new Map<FilePath, Target>();
  const symbols = new Map<SymbolId, Target>();
  const paths = pagePaths(reference.modules.map(({ path }) => path));
  const plans = withReference
    ? reference.modules.map((module) => planModule(module, paths.get(module.path) as string))
    : [];
  for (const { module, file, entries } of plans) {
    modules.set(module.path, { file, anchor: null });
    for (const { symbol, anchor } of entries) {
      for (const { id } of symbol.declarations) symbols.set(id, { file, anchor });
    }
  }
  const targets = { modules, symbols };

  const extra: [string, string][] = [];
  if (options.readme !== null) extra.push(["README.md", options.readme]);
  if (withReference && model.endpoints.length > 0) {
    extra.push(["endpoints.md", endpointsPage(model, targets)]);
  }
  extra.push(["cobertura.md", coveragePage(model, targets)]);
  const files: [string, string][] = [
    [
      "indice.md",
      indexPage(
        model.name,
        reference,
        targets,
        extra.map(([name]) => name),
      ),
    ],
    ...extra,
    ...plans.map((plan): [string, string] => [
      plan.file,
      renderModule(plan, model.origin, targets),
    ]),
  ];

  const zip = zipSync(Object.fromEntries(files.map(([name, text]) => [name, strToU8(text)])), {
    mtime: DATE,
  });
  return { ok: true, fileName: zipName(model.name), mimeType: "application/zip", bytes: zip };
}
