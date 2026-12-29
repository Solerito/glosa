import {
  type DocComment,
  type ReferenceSymbol,
  type StoredProject,
  shownDeclarations,
} from "@glosa/engine";
import { commentsOf, descriptionOf, inherits, summaryOf } from "../../project/docs";
import { firstOf, githubUrl, type IndexFile, type ReferenceData } from "../../project/reference";
import { failReasonText, languageNames } from "../../texts/es-project";
import { agreeing, referenceTexts } from "../../texts/es-reference";
import { CodeView } from "../code-view";
import { Comment, InlineText } from "../comment";
import { Notice } from "../notice";
import { formatNumber } from "../screens/format";
import { ScreenTitle } from "../screens/screen-title";
import { CopyMarkdown } from "./copy";
import {
  Breadcrumb,
  GitHubLink,
  Go,
  Links,
  LinkTo,
  MoreList,
  Passage,
  resolver,
  rowLink,
} from "./parts";

const texts = referenceTexts;

/** De dónde sale la documentación de lo que la hereda. */
export function InheritedDoc({ format }: { format: DocComment["format"] }) {
  const [before, after] = texts.inheritedDoc;
  return (
    <>
      {before}
      <span translate="no">{texts.inheritTag(format === "xml")}</span>
      {after}
    </>
  );
}

/** Una declaración en una lista: nombre, firma, y dónde está en su archivo y en GitHub. */
export function SymbolRow({
  data,
  path,
  entry,
}: {
  data: ReferenceData;
  path: string;
  entry: ReferenceSymbol;
}) {
  const symbol = firstOf(entry);
  const { startLine, endLine } = symbol.span;
  const url = githubUrl(data.model, path, startLine, endLine);
  const shown = shownDeclarations(entry.declarations);
  const summary = summaryOf(shown);
  const inherited = commentsOf(shown).find(({ doc }) => inherits(doc));
  return (
    <div className="py-2">
      <p className="flex flex-wrap items-baseline gap-x-3">
        <Go to={{ symbol: symbol.id }}>
          <span className="font-mono text-sm" translate="no">
            {entry.title ?? symbol.name}
          </span>
        </Go>
        <span className="text-faded text-sm">
          {texts.kinds[symbol.kind]}
          {symbol.exported ? `, ${agreeing(symbol.kind, texts.exported)}` : ""}
        </span>
      </p>
      <p className="whitespace-pre-wrap font-mono text-sm [overflow-wrap:anywhere]" translate="no">
        {symbol.signature}
      </p>
      {summary ? (
        <p className="text-sm [overflow-wrap:anywhere]">
          <InlineText text={summary} resolve={resolver(data)} />
        </p>
      ) : (
        <p className="text-faded text-sm">
          {inherited ? <InheritedDoc format={inherited.doc.format} /> : texts.undocumented}
        </p>
      )}
      <p className="flex flex-wrap gap-x-5 text-sm">
        <Go to={{ module: path, line: startLine }}>{texts.seeInCode(startLine, endLine)}</Go>
        {url && (
          <a href={url} target="_blank" rel="noreferrer noopener" className={rowLink}>
            {texts.github}
          </a>
        )}
      </p>
    </div>
  );
}

export function ModuleView({
  project,
  data,
  file,
  line,
}: {
  project: StoredProject;
  data: ReferenceData;
  file: IndexFile;
  line: number | null;
}) {
  const { path, module } = file;
  const source = data.sources.get(path);
  const url = githubUrl(data.model, path);
  const resolve = resolver(data);
  // Un comentario solo con etiquetas no describe nada.
  const overview = module?.doc ? descriptionOf(module.doc) : "";

  return (
    <div className="space-y-10">
      <header className="space-y-2">
        <Breadcrumb items={[{ label: texts.home, to: {} }]} />
        <ScreenTitle>
          <span className="font-mono text-[1.625rem]" translate="no">
            {file.name}
          </span>
        </ScreenTitle>
        <p className="break-all text-faded text-sm" translate="no">
          {path}
        </p>
        {module && <CopyMarkdown write={() => data.section({ module: path })} />}
      </header>

      {file.failure && (
        <Notice kind="error">
          {texts.failedModule(failReasonText(file.failure, file.language))}
        </Notice>
      )}
      {data.partial.has(path) && <Notice kind="warning">{texts.syntaxErrors}</Notice>}

      <Passage
        note={
          <>
            {module && <p>{texts.lineCount(module.lineCount, formatNumber(module.lineCount))}</p>}
            {module && (
              <p>{(languageNames as Record<string, string>)[module.language] ?? module.language}</p>
            )}
            <GitHubLink url={url} />
          </>
        }
      >
        {overview ? (
          <Comment text={overview} resolve={resolve} format={module?.doc?.format} />
        ) : (
          <p className="text-faded">{texts.undocumented}</p>
        )}
      </Passage>

      {module && (
        <>
          <Passage title={texts.imports}>
            {module.imports.length === 0 ? (
              <p>{texts.noImports}</p>
            ) : (
              <Links id="imports" links={module.imports} marked />
            )}
          </Passage>
          <Passage title={texts.importedBy}>
            {module.importedBy.length === 0 ? (
              <p>{texts.noImporters}</p>
            ) : (
              <Links id="importedBy" links={module.importedBy} marked />
            )}
          </Passage>
          {module.endpoints.length > 0 && (
            <Passage title={texts.endpoints}>
              <MoreList
                id="endpoints"
                items={module.endpoints}
                keyOf={(_, index) => String(index)}
                render={({ endpoint, handler }) => (
                  <div className="py-1">
                    <p className="break-all font-mono text-sm" translate="no">
                      <strong>{endpoint.method}</strong> {endpoint.path}
                    </p>
                    {endpoint.confidence !== "exact" && (
                      <p className="text-sm">
                        {endpoint.confidence === "inferred" ? texts.inferred : texts.ambiguous}
                      </p>
                    )}
                    <p className="text-faded text-sm">{texts.framework(endpoint.framework)}</p>
                    {handler ? <LinkTo link={handler} /> : <p>{texts.noHandler}</p>}
                  </div>
                )}
              />
            </Passage>
          )}
          <Passage title={texts.symbols}>
            {module.symbols.length === 0 ? (
              <p>{texts.noSymbols}</p>
            ) : (
              <MoreList
                id="symbols"
                className="divide-y divide-faded/30 rounded bg-leaf px-4"
                items={module.symbols}
                keyOf={(entry) => firstOf(entry).id}
                render={(entry) => <SymbolRow data={data} path={path} entry={entry} />}
              />
            )}
          </Passage>
        </>
      )}

      <section className="space-y-2">
        <h2 className="font-semibold text-lg leading-7">{texts.code}</h2>
        {source === undefined ? (
          <p>{texts.noSource}</p>
        ) : (
          <div className="max-[899px]:-mx-4">
            <CodeView
              project={project}
              path={path}
              source={source}
              markedLine={line ?? undefined}
              label={texts.codeLabel(file.name)}
            />
          </div>
        )}
      </section>
    </div>
  );
}
