// La página de un módulo (R17 y R18 de la 1.6). Primero se ponen los títulos de todas, para que los
// enlaces entre ellas sepan a dónde van; después se escribe cada una.
import type { DocComment, ProjectOrigin, SymbolNode } from "../../model/project";
import { shownDeclarations } from "../identity";
import {
  blocks,
  codeSpan,
  encodePath,
  fenced,
  fenceInfo,
  flat,
  hasFence,
  inline,
  leadAndRest,
  oneLine,
  type TextContext,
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
    const name = flat(symbol.title ?? symbol.declarations[0]?.qualifiedName ?? "");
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

/** En una celda de una tabla. */
const cell = (text: string, anchors: ReadonlySet<string>) =>
  inline(oneLine(text), { anchors, table: true });

/** En un comentario XML, el código de un elemento de lista viene pegado a él. */
const contextOf = (doc: DocComment | null | undefined, anchors: ReadonlySet<string>) => ({
  anchors,
  isGlued: doc?.format === "xml",
});

/** Lo que va detrás de una etiqueta: el primer párrafo en su línea, y sus demás bloques debajo. */
const labelled = (head: (lead: string) => string, text: string, context: TextContext) => {
  const { lead, rest } = leadAndRest(text, context);
  return rest === "" ? head(lead) : `${head(lead)}\n\n${rest}`;
};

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
      cell(text, anchors),
    ];
  });
  // Los que el comentario nombra y no están en la firma, como `options.limite`.
  for (const [name, text] of documented) {
    rows.push([codeSpan(name, true), "", cell(text, anchors)]);
  }
  if (rows.length === 0) return null;
  return table([TEXTS.parameter, TEXTS.type, TEXTS.description], rows);
}

function returns(symbol: SymbolNode, anchors: ReadonlySet<string>): string | null {
  const type = codeSpan(symbol.callable?.returnType?.text ?? "");
  const text = symbol.doc?.returns;
  if (type === "" && !text) return null;
  return labelled(
    (lead) => `**${TEXTS.returns}:** ${[type, lead].filter(Boolean).join(" — ")}`.trimEnd(),
    text ?? "",
    contextOf(symbol.doc, anchors),
  );
}

/** El nombre con el que empieza un `@throws` sin llaves: `Error si…` o `{@link Error} si…`. */
function writtenType(text: string): string {
  const link = /^\{@link(?:code|plain)?[ \t]+([^\s|}]{1,200})/.exec(text);
  if (link) return link[1] as string;
  const word = text.split(/\s/, 1)[0] as string;
  let end = word.length;
  while (end > 0 && ":,.;".includes(word.charAt(end - 1))) end -= 1;
  return word.slice(0, end);
}

/** Cómo se llama un tipo de error, lo lance o no el código hacia fuera. */
const ERROR_NAME = /(?:Error|Exception)$/;

/** Las líneas de un elemento de lista, detrás de la primera. */
const indented = (text: string) =>
  text
    .split("\n")
    .map((line) => (line === "" ? "" : `  ${line}`))
    .join("\n");

/** Lo que dice el comentario y, además, lo que se lanza en el código sin que lo diga. */
function errors(declarations: SymbolNode[], anchors: ReadonlySet<string>): string | null {
  const lines: string[] = [];
  const named = new Set<string>();
  const written = new Set<string>();
  let isUnknownSaid = false;
  const thrown = new Set(
    declarations.flatMap(({ callable }) => (callable?.throws ?? []).map(({ type }) => type)),
  );
  for (const { doc } of declarations) {
    for (const { type, text } of doc?.throws ?? []) {
      // Vacío no dice nada: ni nombra un tipo ni calla el error sin tipo.
      if (!type && !text) continue;
      const name = type || writtenType(text);
      named.add(name);
      // Sin llaves, puede que empiece por un tipo: entonces habla de ese, no del que no lo tiene.
      // El que se captura dentro no está entre los lanzados, y se conoce por el nombre.
      isUnknownSaid ||= type === "" && !thrown.has(name) && !ERROR_NAME.test(name);
      const span = codeSpan(type);
      // Sin tipo, el texto abre la línea de la lista: se escribe como cualquier bloque.
      const item = span
        ? labelled((lead) => [span, lead].filter(Boolean).join(": "), text, contextOf(doc, anchors))
        : blocks(text, contextOf(doc, anchors));
      if (item !== "") written.add(indented(item).slice(2));
    }
  }
  for (const item of written) lines.push(`- ${item}`);
  for (const { callable } of declarations) {
    for (const { type, span } of callable?.throws ?? []) {
      // Sin tipo, solo si el comentario no ha dicho ya uno así.
      if (type === null ? isUnknownSaid : named.has(type)) continue;
      if (type === null) isUnknownSaid = true;
      else named.add(type);
      const what = type === null ? TEXTS.unknownError : codeSpan(type);
      lines.push(`- ${what} (${TEXTS.line} ${span.startLine})`);
    }
  }
  return lines.length > 0 ? `**${TEXTS.errors}:**\n\n${lines.join("\n")}` : null;
}

/** Con vallas dentro, lo de fuera es texto, sin cursiva ni negrita; sin ellas, todo es código. */
const example = (text: string, language: string, anchors: ReadonlySet<string>): string =>
  hasFence(text) ? blocks(text, { anchors, isLiteral: true }, language) : fenced(text, language);

const tagText = (doc: DocComment, tag: string) =>
  doc.tags.filter(({ name }) => name.toLowerCase() === tag).map(({ text }) => text);

/** La descripción de un comentario; `null` si no dice nada de eso. */
function description(doc: DocComment, anchors: ReadonlySet<string>): string | null {
  // El resumen y lo que sigue se leen juntos: una nota o un `::` del uno alcanza al otro.
  const main = [doc.summary, doc.description].filter(Boolean).join("\n\n");
  const parts = [main, ...tagText(doc, "remarks")]
    .map((text) => blocks(text, contextOf(doc, anchors)))
    .filter(Boolean);
  return parts.length > 0 ? parts.join("\n\n") : null;
}

/** Si hay algo escrito: un `@param` o un `@returns` sin texto no dicen nada. */
const saysSomething = (doc: DocComment) =>
  doc.summary !== "" ||
  doc.description !== "" ||
  doc.params.some(({ text }) => text !== "") ||
  Boolean(doc.returns) ||
  doc.throws.some(({ type, text }) => type !== "" || text !== "") ||
  doc.examples.some((text) => text !== "") ||
  doc.deprecated !== null ||
  tagText(doc, "remarks").some((text) => text !== "") ||
  tagText(doc, "inheritdoc").length > 0;

/** El aviso de obsoleto y la descripción. */
function about(doc: DocComment, anchors: ReadonlySet<string>): (string | null)[] {
  const deprecated =
    doc.deprecated === null
      ? null
      : labelled(
          (lead) => `**${TEXTS.deprecated}.** ${lead}`.trimEnd(),
          doc.deprecated,
          contextOf(doc, anchors),
        );
  // Se dice como está escrito en el código.
  const inheritsText = doc.format === "xml" ? TEXTS.inheritsXmlDoc : TEXTS.inheritsDoc;
  const inherited = tagText(doc, "inheritdoc").length > 0 ? inheritsText : null;
  return [deprecated, description(doc, anchors) ?? inherited];
}

const examples = (texts: string[], language: string, anchors: ReadonlySet<string>) =>
  texts
    .filter((text) => text !== "")
    .map((text) => `**${TEXTS.example}:**\n\n${example(text, language, anchors)}`);

/**
 * Varias firmas, cada una con sus parámetros y su retorno. Lo que dicen los comentarios va una vez,
 * arriba, si todos dicen lo mismo; si no, cada uno junto a su firma. Los textos de los parámetros no
 * se copian de una firma a otra: cada uno sale donde está escrito.
 */
function overloads(
  shown: SymbolNode[],
  documented: SymbolNode[],
  anchors: ReadonlySet<string>,
): (string | null)[] {
  const said = ({ doc }: SymbolNode) =>
    doc && saysSomething(doc) ? about(doc, anchors).filter(Boolean).join("\n\n") : "";
  const all = new Set(documented.map(said));
  const isShared = all.size < 2;
  // El de una que no es una firma no tiene bloque propio.
  const above = isShared ? all : new Set(documented.filter(({ callable }) => !callable).map(said));
  const found = new Map<string, { signature: string; parts: (string | null)[] }>();
  for (const declaration of shown) {
    const { callable, signature } = declaration;
    if (callable === null) continue;
    const parts = [
      isShared ? null : said(declaration),
      parameters(declaration, anchors),
      returns(declaration, anchors),
    ];
    const key = JSON.stringify(parts);
    if (!found.has(key)) found.set(key, { signature, parts });
  }
  const listed = [...found.values()].flatMap(({ signature, parts }) => {
    if (found.size === 1) return parts;
    return parts.some(Boolean) ? [`**${codeSpan(signature)}**`, ...parts] : [];
  });
  return [...above, ...listed];
}

/** Lo que dicen los comentarios de un símbolo y sus firmas. */
function documentation(
  shown: SymbolNode[],
  documented: SymbolNode[],
  language: string,
  anchors: ReadonlySet<string>,
): (string | null)[] {
  if (shown.filter(({ callable }) => callable !== null).length > 1) {
    const written = new Set(documented.flatMap(({ doc }) => doc?.examples ?? []));
    return [...overloads(shown, documented, anchors), ...examples([...written], language, anchors)];
  }
  return (documented.length > 0 ? documented : shown.slice(0, 1)).flatMap((declaration) => {
    const { doc } = declaration;
    return [
      ...(doc ? about(doc, anchors) : []),
      parameters(declaration, anchors),
      returns(declaration, anchors),
      ...examples(doc?.examples ?? [], language, anchors),
    ];
  });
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
  const declarations = shownDeclarations(symbol.declarations);
  const first = declarations[0] as SymbolNode;
  const isExported = first.parentId === null && declarations.some(({ exported }) => exported);
  const facts = [
    KINDS[first.kind],
    ...(isExported ? [TEXTS.exported] : []),
    location(first, module.path, origin),
  ];
  const language = fenceInfo(module.language);

  // Cada comentario distinto, una vez.
  const seen = new Set<string>();
  const documented = declarations.filter(({ doc }) => {
    if (!doc || !saysSomething(doc)) return false;
    const key = JSON.stringify({ ...doc, span: null });
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  return [
    `${"#".repeat(level)} ${codeSpan(heading)}${suffix}`,
    facts.join(" · "),
    fenced(declarations.map(({ signature }) => signature).join("\n"), language),
    documented.length > 0 ? null : TEXTS.undocumented,
    ...documentation(declarations, documented, language, anchors),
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
      `${module.lineCount} ${module.lineCount === 1 ? TEXTS.line : TEXTS.lines}`,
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
