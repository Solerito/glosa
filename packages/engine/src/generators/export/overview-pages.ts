// El índice, los endpoints y la cobertura.
import type { ProjectModel } from "../../model/project";
import { codeSpan, inline, prose, table } from "../markdown";
import type { Reference, ReferenceModule } from "../reference/build";
import { CERTAINTY, REASONS, TEXTS } from "../texts";
import { isCutByTime, unreadSources } from "../unread";
import { href, linked, type Targets } from "./links";

/** De la descripción de un módulo en el índice. */
const MAX_SUMMARY = 200;

const page = (parts: string[]) => `${parts.join("\n\n")}\n`;

const link = (text: string, from: string, file: string) =>
  `[${text}](${href(from, { file, anchor: null })})`;

function summaryOf({ doc }: ReferenceModule): string {
  // Solo la prosa: un bloque de código no se junta con ella.
  const text = prose(doc?.summary ?? "");
  if (text === "") return "";
  if (text.length <= MAX_SUMMARY) return `: ${inline(text)}`;
  // Sin dejar media pareja: un emoji no se parte.
  const last = text.charCodeAt(MAX_SUMMARY - 1);
  const end = last >= 0xd800 && last <= 0xdbff ? MAX_SUMMARY - 1 : MAX_SUMMARY;
  return `: ${inline(`${text.slice(0, end)}…`)}`;
}

/** Lo primero que hay que saber: que no está todo. */
const cutNotice = (model: ProjectModel): string[] => (isCutByTime(model) ? [TEXTS.cutByTime] : []);

/** Los módulos, o por qué faltan: sin leer nada, no se sabe si los hay. */
function moduleSections(model: ProjectModel, sections: string[]): string[] {
  const { count, isAll } = unreadSources(model);
  const cut = cutNotice(model);
  if (isAll) return [...cut, TEXTS.nothingRead];
  if (count > 0) return [...cut, TEXTS.someUnread(count), ...sections];
  return [...cut, ...(sections.length > 0 ? sections : [TEXTS.noModules])];
}

export function indexPage(
  model: ProjectModel,
  { modules }: Reference,
  targets: Targets,
  files: readonly string[],
): string {
  const from = "indice.md";
  const titles: Record<string, string> = {
    "README.md": TEXTS.readme,
    "endpoints.md": TEXTS.endpoints,
    "cobertura.md": TEXTS.coverage,
  };
  const folders = new Map<string, string[]>();
  for (const module of modules) {
    const slash = module.path.lastIndexOf("/");
    const folder = slash < 0 ? "" : module.path.slice(0, slash);
    const fileName = module.path.slice(slash + 1);
    const line = `- ${linked(fileName, from, targets.modules.get(module.path))}${summaryOf(module)}`;
    const lines = folders.get(folder);
    if (lines) lines.push(line);
    else folders.set(folder, [line]);
  }
  const sections = [...folders]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .flatMap(([folder, lines]) => [
      `### ${folder === "" ? TEXTS.root : codeSpan(folder)}`,
      lines.join("\n"),
    ]);
  const others = files.map((file) => `- ${link(titles[file] ?? file, from, file)}`);
  return page([
    `# ${codeSpan(model.name) || TEXTS.index}`,
    others.join("\n"),
    `## ${TEXTS.modules}`,
    ...moduleSections(model, sections),
  ]);
}

export function endpointsPage(model: ProjectModel, targets: Targets): string {
  const from = "endpoints.md";
  const names = new Map(model.symbols.map(({ id, qualifiedName }) => [id, qualifiedName]));
  const rows = [...model.endpoints]
    .sort(
      (a, b) =>
        (a.path < b.path ? -1 : a.path > b.path ? 1 : 0) ||
        (a.method < b.method ? -1 : a.method > b.method ? 1 : 0),
    )
    .map(({ method, path, handlerId, framework, confidence, at }) => {
      const target = handlerId === null ? undefined : targets.symbols.get(handlerId);
      const handler = target?.title ?? names.get(handlerId ?? "") ?? "";
      return [
        method,
        codeSpan(path, true),
        `${linked(at.path, from, targets.modules.get(at.path), true)}, ${TEXTS.line} ${at.span.startLine}`,
        handlerId === null ? "" : linked(handler, from, target, true),
        codeSpan(framework, true),
        CERTAINTY[confidence],
      ];
    });
  const headers = [
    TEXTS.method,
    TEXTS.path,
    TEXTS.file,
    TEXTS.handler,
    TEXTS.framework,
    TEXTS.certainty,
  ];
  return page([`# ${TEXTS.endpoints}`, link(TEXTS.index, from, "indice.md"), table(headers, rows)]);
}

export function coveragePage(model: ProjectModel, targets: Targets): string {
  const from = "cobertura.md";
  const { documented, total, byModule, missing } = model.coverage;
  const paths = new Map(model.modules.map(({ id, path }) => [id, path]));
  const symbols = new Map(model.symbols.map((symbol) => [symbol.id, symbol]));
  const parts = [`# ${TEXTS.coverage}`, link(TEXTS.index, from, "indice.md"), ...cutNotice(model)];
  const { count, isAll } = unreadSources(model);
  if (isAll) return page([...parts, TEXTS.nothingRead]);
  const unread = count > 0 ? [TEXTS.someUnread(count)] : [];
  if (total === 0) {
    const nothing = count > 0 ? TEXTS.nothingToCountInRead : TEXTS.nothingToCount;
    return page([...parts, nothing, ...unread]);
  }

  const moduleRows = byModule.map(({ moduleId, documented, total }) => {
    const path = paths.get(moduleId) ?? "";
    return [linked(path, from, targets.modules.get(path), true), `${documented} / ${total}`];
  });
  parts.push(
    TEXTS.summary(documented, total),
    ...unread,
    `## ${TEXTS.byModule}`,
    table([TEXTS.module, TEXTS.documented], moduleRows),
  );
  const missingRows = missing.flatMap(({ symbolId, reasons }) => {
    const symbol = symbols.get(symbolId);
    if (!symbol) return [];
    const path = paths.get(symbol.moduleId) ?? "";
    const target = targets.symbols.get(symbolId);
    return [
      [
        linked(target?.title ?? symbol.qualifiedName, from, target, true),
        codeSpan(path, true),
        String(symbol.span.startLine),
        reasons.map((reason) => REASONS[reason]).join(", "),
      ],
    ];
  });
  if (missingRows.length > 0) {
    parts.push(
      `## ${TEXTS.missing}`,
      table([TEXTS.symbol, TEXTS.file, TEXTS.lineHeader, TEXTS.reasons], missingRows),
    );
  }
  return page(parts);
}
