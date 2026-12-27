import type { ReferenceData } from "../../project/reference";
import { isTruncated, unreadText } from "../../project/summary";
import { failReasonText, summaryTexts } from "../../texts/es-project";
import { referenceTexts } from "../../texts/es-reference";
import { InlineText } from "../comment";
import { Notice } from "../notice";
import { formatNumber } from "../screens/format";
import { ScreenTitle } from "../screens/screen-title";
import { Go, LinkTo, MoreList, Passage, resolver } from "./parts";

const texts = referenceTexts;

export function symbolCount(count: number) {
  return texts.symbolCount(count, formatNumber(count));
}

export function ReferenceHome({ data }: { data: ReferenceData }) {
  // Por carpeta y, dentro, por nombre: el título de la carpeta sale al cambiar.
  const byFolder = [...data.ordered]
    .map((file) => ({
      file,
      folder: file.path.slice(0, Math.max(0, file.path.lastIndexOf("/"))),
    }))
    .sort((a, b) => (a.folder < b.folder ? -1 : a.folder > b.folder ? 1 : 0));
  const firstOfFolder = new Set<string>();
  let previous: string | null = null;
  for (const { file, folder } of byFolder) {
    if (folder !== previous) firstOfFolder.add(file.path);
    previous = folder;
  }
  const unread = unreadText(data.model);

  return (
    <div className="space-y-10">
      <header className="space-y-1">
        <ScreenTitle>{texts.title}</ScreenTitle>
        <p className="break-all text-faded text-lg" translate="no">
          {data.model.name}
        </p>
      </header>

      {isTruncated(data.model) && <Notice kind="warning">{summaryTexts.truncated}</Notice>}
      {unread && <Notice kind="error">{unread}</Notice>}

      {!unread && (
        <Passage title={texts.endpoints}>
          {data.endpoints.length === 0 ? (
            <p>{texts.noEndpoints}</p>
          ) : (
            <MoreList
              id="endpoints"
              className="divide-y divide-faded/30 rounded bg-leaf px-4"
              items={data.endpoints}
              keyOf={(_, index) => String(index)}
              render={({ endpoint, handler, path }) => (
                <div className="py-3">
                  <p className="break-all font-mono text-sm" translate="no">
                    <strong>{endpoint.method}</strong> {endpoint.path}
                  </p>
                  {endpoint.confidence !== "exact" && (
                    <p className="text-sm">
                      {endpoint.confidence === "inferred" ? texts.inferred : texts.ambiguous}
                    </p>
                  )}
                  <p className="text-faded text-sm">{texts.framework(endpoint.framework)}</p>
                  <div className="flex flex-wrap items-center gap-x-3">
                    {handler ? (
                      <>
                        <span className="text-sm">{texts.handler}</span>
                        <LinkTo link={handler} />
                      </>
                    ) : (
                      <>
                        <span className="text-sm">{texts.noHandler}</span>
                        <Go to={{ module: path, line: endpoint.at.span.startLine }}>
                          <span translate="no">{path}</span>
                        </Go>
                      </>
                    )}
                  </div>
                </div>
              )}
            />
          )}
        </Passage>
      )}

      <Passage title={texts.modules}>
        {byFolder.length === 0 ? (
          <p>{texts.noModules}</p>
        ) : (
          <MoreList
            id="modules"
            items={byFolder}
            keyOf={({ file }) => file.path}
            render={({ file, folder }) => (
              <>
                {firstOfFolder.has(file.path) && (
                  <h3 className="pt-4 pb-1 font-mono text-faded text-sm" translate="no">
                    {folder === "" ? <span translate="yes">{texts.root}</span> : `${folder}/`}
                  </h3>
                )}
                <p className="flex flex-wrap items-baseline justify-between gap-x-4">
                  <Go to={{ module: file.path }}>
                    <span className="font-mono text-sm" translate="no">
                      {file.name}
                    </span>
                  </Go>
                  <span className="text-faded text-sm tabular-nums">
                    {file.failure
                      ? texts.failedDetail(failReasonText(file.failure, file.language))
                      : symbolCount(file.symbols)}
                  </span>
                </p>
                {file.module?.doc?.summary && (
                  <p className="text-sm [overflow-wrap:anywhere]">
                    <InlineText text={file.module.doc.summary} resolve={resolver(data)} />
                  </p>
                )}
              </>
            )}
          />
        )}
      </Passage>
    </div>
  );
}
