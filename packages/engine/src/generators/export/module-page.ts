// La página de un módulo (R17 y R18 de la 1.6). Primero se ponen los títulos de todas, para que los
// enlaces entre ellas sepan a dónde van; después se escribe cada una.
import type { DocComment, ProjectOrigin, SymbolNode } from "../../model/project";
import {
  blocks,
  clean,
  codeSpan,
  encodePath,
  fenced,
  fenceInfo,
  flat,
  inline,
  table,
} from "../markdown";
import type { ReferenceLink, ReferenceModule, ReferenceSymbol } from "../reference/build";
import { CERTAINTY, KINDS, TEXTS } from "../texts";
import { href, linked, referenceLink, type Targets } from "./links";
import { createSlugger, slugOf } from "./names";

interface Entry {
  symbol: ReferenceSymbol;
  heading: string;
  /** Lo que sigue al nombre en el título, fuera del código. */
  suffix: string;
  anchor: string;
  level: number;
  /** Cuántos padres tiene en la página. El nivel del título se topa; esto, no. */
  depth: number;
}

export interface PagePlan {
  module: ReferenceModule;
  file: string;
  entries: Entry[];
  anchors: Set<string>;
}

const isPrivate = ({ declarations }: ReferenceSymbol) =>
  declarations.every(({ visibility, parentId }) => visibility === "private" && parentId !== null);

export function planModule(module: ReferenceModule, file: string): PagePlan {
  const slug = createSlugger();
  const anchors = new Set<string>();
  const heading = (text: string) => {
    const anchor = slug(text);
    anchors.add(anchor);
    return anchor;
  };
  heading(flat(module.path));
  if (module.imports.length + module.importedBy.length > 0) heading(TEXTS.dependencies);
  if (module.endpoints.length > 0) heading(TEXTS.endpoints);
  heading(TEXTS.symbols);

  const entries: Entry[] = [];
  // Con pila: hay árboles de miles de niveles.
  const stack = module.symbols.map((symbol) => ({ symbol, depth: 0 })).reverse();
  for (let item = stack.pop(); item; item = stack.pop()) {
    const { symbol, depth } = item;
    if (isPrivate(symbol)) continue;
    const name = flat(symbol.declarations[0]?.qualifiedName ?? "");
    // De `$` GitHub no saca ningún nombre al que enlazar: el título lleva además qué es.
    const kind = symbol.declarations[0]?.kind;
    const suffix = slugOf(name) === "" && kind ? ` (${KINDS[kind].toLowerCase()})` : "";
    const level = Math.min(depth + 3, 6);
    entries.push({ symbol, heading: name, suffix, anchor: heading(name + suffix), level, depth });
    for (let at = symbol.children.length - 1; at >= 0; at -= 1) {
      stack.push({ symbol: symbol.children[at] as ReferenceSymbol, depth: depth + 1 });
    }
  }
  return { module, file, entries, anchors };
}

/** Archivo y línea, con enlace a GitHub si viene de allí. */
function location({ span }: SymbolNode, path: string, origin: ProjectOrigin): string {
  const text = `${codeSpan(path)}, ${TEXTS.line} ${span.startLine}`;
  if (origin.kind !== "github") return text;
  const { owner, repo, ref } = origin;
  const lines = `#L${span.startLine}${span.endLine > span.startLine ? `-L${span.endLine}` : ""}`;
  const base = `https://github.com/${encodePath(owner)}/${encodePath(repo)}/blob/${encodePath(ref)}`;
  return `[${text}](${base}/${encodePath(path)}${lines})`;
}

/** En una celda o detrás de una etiqueta. */
const oneLine = (text: string, anchors: ReadonlySet<string>, isCell = false) =>
  inline(flat(text), { anchors, table: isCell });

function parameters(symbol: SymbolNode, anchors: ReadonlySet<string>): string | null {
  const documented = new Map<string, string>();
  for (const { name, text } of symbol.doc?.params ?? []) documented.set(name, text);
  const rows = (symbol.callable?.parameters ?? []).map((parameter) => {
    const { name, type, optional, rest, defaultValue } = parameter;
    const mark = optional && defaultValue === null && !rest ? "?" : "";
    const value = defaultValue === null ? "" : ` = ${defaultValue}`;
    const text = documented.get(name) ?? "";
    documented.delete(name);
    // Con palabras: `...` o `*` es la sintaxis de un lenguaje, y aquí no se sabe de cuál.
    const note = rest ? ` (${TEXTS.rest})` : "";
    return [
      `${codeSpan(`${name}${mark}${value}`, true)}${note}`,
      codeSpan(type?.text ?? "", true),
      oneLine(text, anchors, true),
    ];
  });
  // Los que el comentario nombra y no están en la firma, como `options.limite`.
  for (const [name, text] of documented) {
    rows.push([codeSpan(name, true), "", oneLine(text, anchors, true)]);
  }
  if (rows.length === 0) return null;
  return table([TEXTS.parameter, TEXTS.type, TEXTS.description], rows);
}

function returns(symbol: SymbolNode, anchors: ReadonlySet<string>): string | null {
  const type = codeSpan(symbol.callable?.returnType?.text ?? "");
  const text = oneLine(symbol.doc?.returns ?? "", anchors);
  if (type === "" && text === "") return null;
  return `**${TEXTS.returns}:** ${[type, text].filter(Boolean).join(" — ")}`;
}

/** Lo que dice el comentario y, además, lo que se lanza en el código sin que lo diga. */
function errors(declarations: SymbolNode[], anchors: ReadonlySet<string>): string | null {
  const lines: string[] = [];
  const named = new Set<string>();
  const written = new Set<string>();
  for (const { doc } of declarations) {
    for (const { type, text } of doc?.throws ?? []) {
      named.add(type);
      const span = codeSpan(type);
      // Sin tipo, el texto abre la línea de la lista y no puede abrir nada más.
      const line = span
        ? [span, oneLine(text, anchors)].filter(Boolean).join(": ")
        : blocks(flat(text), { anchors });
      if (line !== "") written.add(line);
    }
  }
  for (const line of written) lines.push(`- ${line}`);
  for (const { callable } of declarations) {
    for (const { type, span } of callable?.throws ?? []) {
      if (type === null || named.has(type)) continue;
      named.add(type);
      lines.push(`- ${codeSpan(type)} (${TEXTS.line} ${span.startLine})`);
    }
  }
  return lines.length > 0 ? `**${TEXTS.errors}:**\n\n${lines.join("\n")}` : null;
}

/** Un ejemplo que ya viene entre vallas se enseña sin ellas. */
function example(text: string, language: string): string {
  const lines = clean(text).split("\n");
  const first = lines[0] ?? "";
  if (lines.length > 1 && first.startsWith("```") && lines.at(-1)?.trim() === "```") {
    const info = fenceInfo(first.slice(3).trim()) || language;
    return fenced(lines.slice(1, -1).join("\n"), info);
  }
  return fenced(text, language);
}

const tagText = (doc: DocComment, tag: string) =>
  doc.tags.filter(({ name }) => name.toLowerCase() === tag).map(({ text }) => text);

/** La descripción de un comentario; `null` si no dice nada de eso. */
function description(doc: DocComment, anchors: ReadonlySet<string>): string | null {
  const parts = [doc.summary, doc.description, ...tagText(doc, "remarks")]
    .map((text) => blocks(text, { anchors }))
    .filter(Boolean);
  return parts.length > 0 ? parts.join("\n\n") : null;
}

const saysSomething = (doc: DocComment) =>
  doc.summary !== "" ||
  doc.description !== "" ||
  doc.params.length > 0 ||
  doc.returns !== null ||
  doc.throws.length > 0 ||
  doc.examples.length > 0 ||
  doc.deprecated !== null ||
  tagText(doc, "remarks").length > 0 ||
  tagText(doc, "inheritdoc").length > 0;

/** Lo de una sobrecarga con su comentario. */
function documentation(
  symbol: SymbolNode,
  language: string,
  anchors: ReadonlySet<string>,
): (string | null)[] {
  const { doc } = symbol;
  if (!doc) return [parameters(symbol, anchors), returns(symbol, anchors)];
  const deprecated =
    doc.deprecated === null
      ? null
      : `**${TEXTS.deprecated}.** ${oneLine(doc.deprecated, anchors)}`.trimEnd();
  // Se dice como está escrito en el código.
  const inheritsText = doc.format === "xml" ? TEXTS.inheritsXmlDoc : TEXTS.inheritsDoc;
  const inherited = tagText(doc, "inheritdoc").length > 0 ? inheritsText : null;
  return [
    deprecated,
    description(doc, anchors) ?? inherited,
    parameters(symbol, anchors),
    returns(symbol, anchors),
    ...doc.examples
      .filter((text) => text !== "")
      .map((text) => `**${TEXTS.example}:**\n\n${example(text, language)}`),
  ];
}

function relations(symbol: ReferenceSymbol, file: string, targets: Targets): string[] {
  const list = (label: string, links: ReferenceLink[], isMarked = false) => {
    if (links.length === 0) return [];
    const names = links.map((link) => {
      const mark = isMarked && link.confidence !== "exact" ? ` (${TEXTS.possible})` : "";
      return referenceLink(link, file, targets) + mark;
    });
    return [`**${label}:** ${names.join(", ")}`];
  };
  return [
    ...list(TEXTS.inherits, symbol.inherits, true),
    ...list(TEXTS.inheritedBy, symbol.inheritedBy, true),
    ...list(TEXTS.calls, symbol.calls.exact),
    ...list(TEXTS.maybeCalls, symbol.calls.possible),
    ...list(TEXTS.calledBy, symbol.calledBy.exact),
    ...list(TEXTS.maybeCalledBy, symbol.calledBy.possible),
  ];
}

function symbolSection(
  { symbol, heading, suffix, level }: Entry,
  plan: PagePlan,
  origin: ProjectOrigin,
  targets: Targets,
): (string | null)[] {
  const { module, file, anchors } = plan;
  const { declarations } = symbol;
  const first = declarations[0] as SymbolNode;
  const isExported = first.parentId === null && declarations.some(({ exported }) => exported);
  const facts = [
    KINDS[first.kind],
    ...(isExported ? [TEXTS.exported] : []),
    location(first, module.path, origin),
  ];
  const language = fenceInfo(module.language);

  // Cada comentario distinto, con sus parámetros; sin ninguno, la primera declaración.
  const seen = new Set<string>();
  const documented = declarations.filter(({ doc }) => {
    if (!doc || !saysSomething(doc)) return false;
    const key = JSON.stringify({ ...doc, span: null });
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const shown = documented.length > 0 ? documented : [first];

  return [
    `${"#".repeat(level)} ${codeSpan(heading)}${suffix}`,
    facts.join(" · "),
    fenced(declarations.map(({ signature }) => signature).join("\n"), language),
    documented.length > 0 ? null : TEXTS.undocumented,
    ...shown.flatMap((declaration) => documentation(declaration, language, anchors)),
    errors(declarations, anchors),
    ...relations(symbol, file, targets),
  ];
}

function endpointTable({ module, file }: PagePlan, targets: Targets): string {
  const rows = module.endpoints.map(({ endpoint, handler }) => [
    endpoint.method,
    codeSpan(endpoint.path, true) +
      (endpoint.confidence === "exact" ? "" : ` (${CERTAINTY[endpoint.confidence]})`),
    handler?.kind === "symbol"
      ? linked(handler.name, file, targets.symbols.get(handler.id), true)
      : "",
    String(endpoint.at.span.startLine),
  ]);
  return table([TEXTS.method, TEXTS.path, TEXTS.handler, TEXTS.lineHeader], rows);
}

/** Como van en la página, para que una parte de ella sea un trozo exacto. */
const joined = (parts: (string | null)[]) => `${parts.filter(Boolean).join("\n\n")}\n`;

/** El trozo de la página con el símbolo `at` y sus descendientes, que van seguidos detrás. */
export function renderSymbol(
  plan: PagePlan,
  at: number,
  origin: ProjectOrigin,
  targets: Targets,
): string {
  const { entries } = plan;
  const { depth } = entries[at] as Entry;
  const parts: (string | null)[] = [];
  let next = at;
  do {
    for (const part of symbolSection(entries[next] as Entry, plan, origin, targets)) {
      parts.push(part);
    }
    next += 1;
  } while ((entries[next]?.depth ?? 0) > depth);
  return joined(parts);
}

export function renderModule(plan: PagePlan, origin: ProjectOrigin, targets: Targets): string {
  const { module, file, entries, anchors } = plan;
  const { doc, imports, importedBy } = module;
  const dependencies = (label: string, links: ReferenceLink[]) => {
    if (links.length === 0) return null;
    const names = links.map((link) => {
      const mark = link.confidence === "exact" ? "" : ` (${TEXTS.possible})`;
      return referenceLink(link, file, targets) + mark;
    });
    return `**${label}:** ${names.join(", ")}`;
  };
  const parts: (string | null)[] = [
    `# ${codeSpan(module.path)}`,
    [
      `[${TEXTS.index}](${href(file, { file: "indice.md", anchor: null })})`,
      codeSpan(module.language),
      `${module.lineCount} ${TEXTS.lines}`,
    ].join(" · "),
    (doc && description(doc, anchors)) ?? TEXTS.undocumented,
    imports.length + importedBy.length > 0 ? `## ${TEXTS.dependencies}` : null,
    dependencies(TEXTS.imports, imports),
    dependencies(TEXTS.importedBy, importedBy),
    module.endpoints.length > 0 ? `## ${TEXTS.endpoints}` : null,
    module.endpoints.length > 0 ? endpointTable(plan, targets) : null,
    `## ${TEXTS.symbols}`,
    entries.length === 0 ? TEXTS.noSymbols : null,
  ];
  for (const entry of entries) {
    for (const part of symbolSection(entry, plan, origin, targets)) parts.push(part);
  }
  return joined(parts);
}
