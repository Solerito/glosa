import type {
  DocComment,
  ReferenceCalls,
  ReferenceLink,
  ReferenceSymbol,
  StoredProject,
  SymbolNode,
} from "@glosa/engine";
import type { Target } from "../../navigation/fragment";
import { lineNotes, MAX_NOTES } from "../../project/notes";
import {
  firstOf,
  githubUrl,
  isExported,
  type ReferenceData,
  type SymbolEntry,
  uniqueSymbol,
} from "../../project/reference";
import { referenceTexts } from "../../texts/es-reference";
import type { CodeNote } from "../annotated-code";
import { CodeView } from "../code-view";
import { Comment, InlineText, type Resolve } from "../comment";
import { Notice } from "../notice";
import { formatNumber } from "../screens/format";
import { ScreenTitle } from "../screens/screen-title";
import { CopyMarkdown } from "./copy";
import { SymbolRow } from "./module";
import {
  Breadcrumb,
  GitHubLink,
  Go,
  Links,
  linkClass,
  MoreList,
  Passage,
  resolver,
  rowLink,
} from "./parts";

const texts = referenceTexts;
/** Las que se llaman desde código: de las demás no se dice que nadie las llama. */
const CALLABLE = new Set(["function", "method", "constructor", "class"]);
/** Las que son una caja en el diagrama de llamadas. */
const DRAWN = new Set(["function", "method", "constructor"]);
/** Las que tienen un tipo que se puede haber dejado sin escribir. */
const TYPED = new Set(["constant", "field", "property", "variable"]);
/** Dos sobrecargas con menos líneas en medio se enseñan en un solo bloque. */
const JOIN_LINES = 8;

const mono = "font-mono text-sm [overflow-wrap:anywhere]";

function Calls({ id, calls }: { id: string; calls: ReferenceCalls }) {
  return (
    <>
      {calls.exact.length > 0 && (
        <>
          <h3 className="pt-2 font-semibold">{texts.certain}</h3>
          <Links id={`${id}-exact`} links={calls.exact} />
        </>
      )}
      {calls.possible.length > 0 && (
        <>
          <h3 className="pt-2 font-semibold">{texts.possible}</h3>
          <Links id={`${id}-possible`} links={calls.possible} />
        </>
      )}
    </>
  );
}

const isEmpty = ({ exact, possible }: ReferenceCalls) => exact.length + possible.length === 0;

const bySafety = (links: readonly ReferenceLink[]): ReferenceCalls => ({
  exact: links.filter(({ confidence }) => confidence === "exact"),
  possible: links.filter(({ confidence }) => confidence !== "exact"),
});

/** Lo que el comentario nombra y no está en ninguna firma: sin tipo, porque no hay dónde mirarlo. */
function Documented({ name, text, resolve }: DocComment["params"][number] & { resolve: Resolve }) {
  return (
    <p className="[overflow-wrap:anywhere]">
      <code className={mono} translate="no">
        {name}
      </code>{" "}
      <InlineText text={text} resolve={resolve} />
    </p>
  );
}

function Parameters({
  declaration,
  fallback,
  resolve,
}: {
  declaration: SymbolNode;
  /** El comentario del símbolo, para la sobrecarga que no tiene el suyo. */
  fallback: DocComment | null;
  resolve: Resolve;
}) {
  const { callable } = declaration;
  const doc = declaration.doc ?? fallback;
  const written = new Map(doc?.params.map(({ name, text }) => [name, text]));
  const parameters = callable?.parameters ?? [];
  const known = new Set(parameters.map(({ name }) => name));
  // Lo documentado que no es un parámetro con nombre propio, como `opciones.sep`.
  // Una vez: con sobrecargas, en la que lleva el comentario.
  const extra = declaration.doc?.params.filter(({ name }) => !known.has(name)) ?? [];
  if (parameters.length + extra.length === 0) return <p>{texts.noParameters}</p>;
  return (
    <>
      <MoreList
        id={`parameters:${declaration.id}`}
        className="space-y-3"
        items={parameters}
        keyOf={(_, index) => String(index)}
        render={({ name, type, optional, rest, defaultValue }) => (
          <>
            <p className={mono} translate="no">
              <strong>{name}</strong>
              {type ? (
                <>: {type.text}</>
              ) : (
                <span className="font-serif text-faded" translate="yes">
                  {" "}
                  {texts.noType}
                </span>
              )}
            </p>
            {(optional || rest || defaultValue !== null) && (
              <p className="text-faded text-sm">
                {[optional && texts.optional, rest && texts.rest].filter(Boolean).join(", ")}
                {(optional || rest) && defaultValue !== null && "."}
                {defaultValue !== null && (
                  <>
                    {" "}
                    {texts.defaultValue}{" "}
                    <code className={mono} translate="no">
                      {defaultValue}
                    </code>
                  </>
                )}
              </p>
            )}
            {written.get(name) ? (
              <p className="[overflow-wrap:anywhere]">
                <InlineText text={written.get(name) as string} resolve={resolve} />
              </p>
            ) : (
              <p className="text-faded">{texts.undocumented}</p>
            )}
          </>
        )}
      />
      {extra.map((param, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: puede haber dos con el mismo nombre.
        <Documented key={index} {...param} resolve={resolve} />
      ))}
    </>
  );
}

const Signature = ({ declaration }: { declaration: SymbolNode }) => (
  <h3 className={`${mono} pt-2 font-semibold`} translate="no">
    {declaration.signature}
  </h3>
);

/** Los tramos de líneas de las sobrecargas, juntando los cercanos. */
function stretches(declarations: readonly SymbolNode[]) {
  const found: { first: number; last: number }[] = [];
  for (const { span } of declarations) {
    const previous = found.at(-1);
    if (previous && span.startLine - previous.last <= JOIN_LINES) {
      previous.last = Math.max(previous.last, span.endLine);
    } else found.push({ first: span.startLine, last: span.endLine });
  }
  return found;
}

function Code({
  project,
  data,
  entry,
}: {
  project: StoredProject;
  data: ReferenceData;
  entry: SymbolEntry;
}) {
  const { declarations } = entry.symbol;
  const { path } = entry.module;
  const source = data.sources.get(path);
  if (source === undefined) return <p>{texts.noSource}</p>;
  const { notes, cut } = lineNotes(data, declarations);
  const name = firstOf(entry.symbol).name;
  const found = stretches(declarations);

  return (
    <>
      {notes.length > 0 && <p className="text-faded text-sm">{texts.notesLabel}</p>}
      {found.map(({ first, last }) => {
        const inside: CodeNote[] = notes
          .filter((note) => note.startLine >= first && note.endLine <= last)
          .map((note) => ({
            id: `${note.startLine}-${note.endLine}`,
            startLine: note.startLine,
            endLine: note.endLine,
            body: (
              <ul className="text-sm">
                {note.calls
                  .filter((call) => !note.throws.includes(call.name))
                  .map((call) => (
                    <li key={call.id}>
                      {call.certain ? texts.noteCalls : texts.noteMayCall}{" "}
                      <Go to={{ symbol: call.id }} className={linkClass}>
                        <span className="font-mono" translate="no">
                          {call.name}
                        </span>
                      </Go>
                    </li>
                  ))}
                {note.throws.map((type, index) => {
                  const thrown = uniqueSymbol(data, type)?.symbol.declarations[0]?.id;
                  const written = (
                    <span className="font-mono [overflow-wrap:anywhere]" translate="no">
                      {type}
                    </span>
                  );
                  return (
                    // biome-ignore lint/suspicious/noArrayIndexKey: dos errores iguales en una línea.
                    <li key={index}>
                      {texts.noteThrows}{" "}
                      {type === "" ? (
                        texts.noteError
                      ) : thrown === undefined ? (
                        written
                      ) : (
                        <Go to={{ symbol: thrown }} className={linkClass}>
                          {written}
                        </Go>
                      )}
                    </li>
                  );
                })}
              </ul>
            ),
          }));
        return (
          <div key={first} className="max-[899px]:-mx-4">
            <CodeView
              project={project}
              path={path}
              source={source}
              first={first}
              last={last}
              notes={inside}
              // Con dos bloques, cada región necesita su nombre.
              label={
                found.length > 1 ? texts.codeStretch(name, first, last) : texts.codeLabel(name)
              }
            />
          </div>
        );
      })}
      {cut && <p className="text-faded text-sm">{texts.notesCut(MAX_NOTES)}</p>}
    </>
  );
}

function Members({
  data,
  path,
  members,
}: {
  data: ReferenceData;
  path: string;
  members: ReferenceSymbol[];
}) {
  return (
    <MoreList
      id="members"
      className="divide-y divide-faded/30 rounded bg-leaf px-4"
      items={members}
      keyOf={(member) => firstOf(member).id}
      render={(member) => <SymbolRow data={data} path={path} entry={member} />}
    />
  );
}

export function SymbolView({
  project,
  data,
  entry,
}: {
  project: StoredProject;
  data: ReferenceData;
  entry: SymbolEntry;
}) {
  const { symbol, module, parent } = entry;
  const first = firstOf(symbol);
  // El comentario es el de la primera sobrecarga que lo tenga. Lo que se ve en el código (lo que
  // lanza, cuánto se ramifica, si es asíncrona) suele estar solo en la que tiene cuerpo.
  const { declarations } = symbol;
  const doc = declarations.find((declaration) => declaration.doc)?.doc ?? null;
  const callables = declarations.filter((declaration) => declaration.callable !== null);
  const callable = callables.length > 0;
  const complexity = Math.max(...callables.map((each) => each.callable?.complexity ?? 0));
  const modifiers = [...new Set(declarations.flatMap((declaration) => declaration.modifiers))];
  const decorators = [...new Set(declarations.flatMap((declaration) => declaration.decorators))];
  const documented = declarations.flatMap((declaration) => declaration.doc?.throws ?? []);
  // Sin llaves, `@throws RangeError si…` deja el tipo al principio del texto.
  const named = new Set(documented.map(({ type, text }) => type || text.split(/\s/, 1)[0]));
  const seen = [
    ...new Set(callables.flatMap((each) => each.callable?.throws.map(({ type }) => type) ?? [])),
  ].filter((type) => (type ? !named.has(type) : documented.every((written) => written.type)));
  const overloads = callables.length > 1;
  // Sin firma que llamar (una clase, una propiedad), lo documentado se enseña tal cual. Como en la
  // exportación: lo de todos sus comentarios, sin repetir.
  const comments = callable ? [] : declarations.flatMap((declaration) => declaration.doc ?? []);
  const documentedParams = [
    ...new Map(
      comments
        .flatMap((comment) => comment.params)
        .map((param) => [JSON.stringify([param.name, param.text]), param]),
    ).values(),
  ];
  const documentedReturns = [...new Set(comments.flatMap((comment) => comment.returns || []))];
  const resolve = resolver(data);
  const { path } = module;
  const start = first.span.startLine;
  const end = Math.max(...symbol.declarations.map((declaration) => declaration.span.endLine));
  const description = [doc?.summary, doc?.description].filter(Boolean).join("\n\n");
  const called = CALLABLE.has(first.kind) || !isEmpty(symbol.calledBy);

  const trail: { label: string; to: Target }[] = [
    { label: texts.home, to: {} },
    { label: path, to: { module: path } },
  ];
  const parentId = parent?.symbol.declarations[0]?.id;
  if (parent && parentId !== undefined) {
    trail.push({ label: firstOf(parent.symbol).name, to: { symbol: parentId } });
  }

  return (
    <div className="space-y-8">
      <header className="space-y-2">
        <Breadcrumb items={trail} />
        <ScreenTitle>
          <span className="break-all font-mono text-[1.625rem]" translate="no">
            {first.qualifiedName}
          </span>
        </ScreenTitle>
        <p className="text-faded">
          {[
            texts.kinds[first.kind],
            first.exported ? texts.exported : texts.notExported,
            first.visibility === "public" ? null : texts.visibility[first.visibility],
            ...modifiers.map((modifier) => texts.modifiers[modifier]),
          ]
            .filter(Boolean)
            .join(", ")}
        </p>
        {isExported(entry) && <CopyMarkdown write={() => data.section({ symbol: first.id })} />}
      </header>

      <Passage
        note={
          <>
            <p>
              <Go to={{ module: path, line: start }}>{texts.seeInCode(start, end)}</Go>
              <span className="block [overflow-wrap:anywhere]" translate="no">
                {path}
              </span>
            </p>
            <GitHubLink url={githubUrl(data.model, path, start, end)} />
            {callable && (
              <p>
                <span className="text-ink">
                  {texts.complexity} {formatNumber(complexity)}
                </span>
                <span className="block">{texts.complexityNote}</span>
              </p>
            )}
            <p>{texts.lineCount(end - start + 1, formatNumber(end - start + 1))}</p>
          </>
        }
      >
        <h2 className="sr-only">{texts.signature}</h2>
        <div className="space-y-1 rounded bg-leaf px-4 py-3">
          {symbol.declarations.map((declaration) => (
            <p
              key={declaration.id}
              className={`${mono} whitespace-pre-wrap font-bold`}
              translate="no"
            >
              {declaration.signature}
            </p>
          ))}
        </div>
        {decorators.length > 0 && (
          <p className={mono} translate="no">
            {decorators.join(" ")}
          </p>
        )}
        {doc?.deprecated !== undefined && doc.deprecated !== null && (
          <Notice kind="warning">
            {texts.deprecated}
            {doc.deprecated && (
              <>
                {": "}
                <InlineText text={doc.deprecated} resolve={resolve} />
              </>
            )}
          </Notice>
        )}
        {/* Aquí irá la explicación con IA (tarea 4.3). */}
        {description ? (
          <div className="text-lg leading-7">
            <Comment text={description} resolve={resolve} />
          </div>
        ) : (
          <p className="text-faded text-lg">{texts.undocumented}</p>
        )}
      </Passage>

      {callable && (
        <>
          <Passage title={texts.parameters}>
            {callables.map((declaration) => (
              <div key={declaration.id} className="space-y-2">
                {overloads && <Signature declaration={declaration} />}
                <Parameters declaration={declaration} fallback={doc} resolve={resolve} />
              </div>
            ))}
          </Passage>
          {first.kind !== "constructor" && (
            <Passage title={texts.returns}>
              {callables.map((declaration) => (
                <div key={declaration.id} className="space-y-2">
                  {overloads && <Signature declaration={declaration} />}
                  {declaration.callable?.returnType ? (
                    <p className={mono} translate="no">
                      {declaration.callable.returnType.text}
                    </p>
                  ) : (
                    <p className="text-faded">{texts.noType}</p>
                  )}
                  {declaration.doc?.returns && (
                    <Comment text={declaration.doc.returns} resolve={resolve} />
                  )}
                </div>
              ))}
            </Passage>
          )}
        </>
      )}
      {documentedParams.length > 0 && (
        <Passage title={texts.parameters}>
          <MoreList
            id={`documented:${first.id}`}
            className="space-y-2"
            items={documentedParams}
            keyOf={(_, index) => String(index)}
            render={(param) => <Documented {...param} resolve={resolve} />}
          />
        </Passage>
      )}
      {documentedReturns.length > 0 && (
        <Passage title={texts.returns}>
          {documentedReturns.map((text) => (
            <Comment key={text} text={text} resolve={resolve} />
          ))}
        </Passage>
      )}
      {!callable && (first.valueType || TYPED.has(first.kind)) && (
        <Passage title={texts.kinds["type-alias"]}>
          {first.valueType ? (
            <p className={mono} translate="no">
              {first.valueType.text}
            </p>
          ) : (
            <p className="text-faded">{texts.noType}</p>
          )}
        </Passage>
      )}

      {documented.length + seen.length > 0 && (
        <Passage title={texts.throws}>
          <ul className="space-y-1">
            {documented.map(({ type, text }, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: puede haber dos iguales.
              <li key={index} className="[overflow-wrap:anywhere]">
                {type && (
                  <code className={mono} translate="no">
                    {type}
                  </code>
                )}{" "}
                <InlineText text={text} resolve={resolve} />
              </li>
            ))}
            {seen.map((type) => (
              <li key={type ?? ""}>
                {type ? (
                  <code className={mono} translate="no">
                    {type}
                  </code>
                ) : (
                  texts.unknownError
                )}
              </li>
            ))}
          </ul>
        </Passage>
      )}

      {(doc?.examples.length ?? 0) > 0 && (
        <Passage title={texts.examples}>
          {doc?.examples.map((example, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: no cambian de sitio.
            <pre key={index} className="code-sample" translate="no">
              {example}
            </pre>
          ))}
        </Passage>
      )}

      {symbol.children.length > 0 && (
        <Passage title={texts.members}>
          <Members data={data} path={path} members={symbol.children} />
        </Passage>
      )}
      {symbol.inherits.length > 0 && (
        <Passage title={texts.inherits} note={<p>{texts.confidenceNote}</p>}>
          <Calls id="inherits" calls={bySafety(symbol.inherits)} />
        </Passage>
      )}
      {symbol.inheritedBy.length > 0 && (
        <Passage
          title={texts.inheritedBy}
          note={symbol.inherits.length === 0 && <p>{texts.confidenceNote}</p>}
        >
          <Calls id="inheritedBy" calls={bySafety(symbol.inheritedBy)} />
        </Passage>
      )}

      <section className="space-y-2">
        <h2 className="font-semibold text-lg leading-7">{texts.code}</h2>
        <Code project={project} data={data} entry={entry} />
      </section>

      {DRAWN.has(first.kind) && (
        <p>
          <Go to={{ view: "diagramas", type: "llamadas", symbol: first.id }}>
            {texts.callDiagram}
          </Go>
        </p>
      )}

      {(called || !isEmpty(symbol.calls)) && (
        <>
          {(CALLABLE.has(first.kind) || !isEmpty(symbol.calls)) && (
            <Passage
              title={texts.calls}
              note={!isEmpty(symbol.calls) && <p>{texts.confidenceNote}</p>}
            >
              {isEmpty(symbol.calls) ? (
                <p>{texts.noCalls}</p>
              ) : (
                <Calls id="calls" calls={symbol.calls} />
              )}
            </Passage>
          )}
          {called && (
            <Passage
              title={first.kind === "constructor" ? texts.instantiatedBy : texts.calledBy}
              note={
                isEmpty(symbol.calledBy) ? (
                  <p>{texts.noCallersNote}</p>
                ) : (
                  isEmpty(symbol.calls) && <p>{texts.confidenceNote}</p>
                )
              }
            >
              {isEmpty(symbol.calledBy) ? (
                <p>{texts.noCallers}</p>
              ) : (
                <Calls id="calledBy" calls={symbol.calledBy} />
              )}
            </Passage>
          )}
        </>
      )}
      <Go to={{ module: path }} className={rowLink}>
        <span translate="no">{path}</span>
      </Go>
    </div>
  );
}
