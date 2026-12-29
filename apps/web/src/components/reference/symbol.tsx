import {
  type DocComment,
  type ReferenceCalls,
  type ReferenceLink,
  type ReferenceSymbol,
  type StoredProject,
  type SymbolNode,
  shownDeclarations,
} from "@glosa/engine";
import type { Target } from "../../navigation/fragment";
import { commentsOf, descriptionOf, hasFence, inherits } from "../../project/docs";
import { lineNotes, MAX_NOTES } from "../../project/notes";
import {
  callersOf,
  firstOf,
  githubUrl,
  isExported,
  type ReferenceData,
  type SymbolEntry,
  uniqueSymbol,
} from "../../project/reference";
import { agreeing, referenceTexts } from "../../texts/es-reference";
import type { CodeNote } from "../annotated-code";
import { CodeView } from "../code-view";
import { Comment, InlineText, type Resolve } from "../comment";
import { Notice } from "../notice";
import { formatNumber } from "../screens/format";
import { ScreenTitle } from "../screens/screen-title";
import { CopyMarkdown } from "./copy";
import { InheritedDoc, SymbolRow } from "./module";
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

/** Cómo se llama un tipo de error, lo lance o no el código hacia fuera. */
const ERROR_NAME = /(?:Error|Exception)$/;

/** El nombre con el que empieza un `@throws` sin llaves: `Error si…` o `{@link Error} si…`. */
function writtenType(text: string): string {
  const link = /^\{@link(?:code|plain)?[ \t]+([^\s|}]{1,200})/.exec(text);
  if (link) return link[1] as string;
  const word = text.split(/\s/, 1)[0] as string;
  let end = word.length;
  while (end > 0 && ":,.;".includes(word.charAt(end - 1))) end -= 1;
  return word.slice(0, end);
}

/**
 * Lo que dicen los comentarios y, además, lo que se lanza sin que lo digan (`null`, sin tipo), con
 * la misma regla que el zip.
 */
function errorsOf(declarations: readonly SymbolNode[]) {
  const documented = [
    ...new Map(
      declarations
        .flatMap((declaration) => declaration.doc?.throws ?? [])
        .filter(({ type, text }) => type !== "" || text !== "")
        // Uno igual en dos sobrecargas sale una vez.
        .map((thrown) => [JSON.stringify([thrown.type, thrown.text]), thrown]),
    ).values(),
  ];
  const thrown = new Set(
    declarations.flatMap(({ callable }) => (callable?.throws ?? []).map(({ type }) => type)),
  );
  const named = new Set(documented.map(({ type, text }) => type || writtenType(text)));
  // Sin llaves, puede que empiece por un tipo: entonces habla de ese, no del que no lo tiene. El
  // que se captura dentro no está entre los lanzados, y se conoce por el nombre.
  const isUnknownSaid = documented.some(({ type, text }) => {
    const name = writtenType(text);
    return type === "" && !thrown.has(name) && !ERROR_NAME.test(name);
  });
  const seen = [...thrown].filter((type) => (type === null ? !isUnknownSaid : !named.has(type)));
  return { documented, seen };
}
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
                    <code className={`${mono} whitespace-pre-wrap`} translate="no">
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
  <h3 className={`${mono} whitespace-pre-wrap pt-2 font-semibold`} translate="no">
    {declaration.signature}
  </h3>
);

/** Cuántas líneas ocupan las declaraciones, sin lo que hay entre ellas. */
function lineTotal(declarations: readonly SymbolNode[]) {
  let total = 0;
  let last = 0;
  for (const { span } of declarations) {
    total += Math.max(0, span.endLine - Math.max(last, span.startLine - 1));
    last = Math.max(last, span.endLine);
  }
  return total;
}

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
  const declarations = shownDeclarations(entry.symbol.declarations);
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
  // Cada sobrecarga puede traer su comentario. Lo que se ve en el código (lo que lanza, cuánto se
  // ramifica, si es asíncrona) suele estar solo en la que tiene cuerpo.
  const declarations = shownDeclarations(symbol.declarations);
  const written = commentsOf(declarations);
  const doc = written[0]?.doc ?? null;
  const callables = declarations.filter((declaration) => declaration.callable !== null);
  const callable = callables.length > 0;
  const complexity = Math.max(...callables.map((each) => each.callable?.complexity ?? 0));
  const modifiers = [...new Set(declarations.flatMap((declaration) => declaration.modifiers))];
  const decorators = [...new Set(declarations.flatMap((declaration) => declaration.decorators))];
  const { documented, seen } = errorsOf(declarations);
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
  // Todos los comentarios de un símbolo son del mismo formato.
  const format = declarations.find(({ doc }) => doc)?.doc?.format;
  const found = stretches(declarations);
  const total = lineTotal(declarations);
  const described = ({ doc }: (typeof written)[number]) =>
    descriptionOf(doc) !== "" || inherits(doc);
  const examples = [
    ...new Set(declarations.flatMap((declaration) => declaration.doc?.examples ?? [])),
  ].filter(Boolean);
  const calledBy = callersOf(entry);
  const called = CALLABLE.has(first.kind) || !isEmpty(calledBy);

  const trail: { label: string; to: Target }[] = [
    { label: texts.home, to: {} },
    { label: path, to: { module: path } },
  ];
  const parentId = parent?.symbol.declarations[0]?.id;
  if (parent && parentId !== undefined) {
    trail.push({
      label: parent.symbol.title ?? firstOf(parent.symbol).name,
      to: { symbol: parentId },
    });
  }

  return (
    <div className="space-y-8">
      <header className="space-y-2">
        <Breadcrumb items={trail} />
        <ScreenTitle>
          <span className="break-all font-mono text-[1.625rem]" translate="no">
            {symbol.title ?? first.qualifiedName}
          </span>
        </ScreenTitle>
        <p className="text-faded">
          {[
            texts.kinds[first.kind],
            first.exported ? agreeing(first.kind, texts.exported) : texts.notExported,
            first.visibility === "public"
              ? null
              : agreeing(first.kind, texts.visibility[first.visibility]),
            ...modifiers.map((modifier) => agreeing(first.kind, texts.modifiers[modifier])),
          ]
            .filter(Boolean)
            .join(", ")}
        </p>
        {isExported(entry) && <CopyMarkdown write={() => data.section({ symbol: first.id })} />}
      </header>

      <Passage
        note={
          <>
            {found.map(({ first: from, last: to }) => (
              <p key={from}>
                <Go to={{ module: path, line: from }}>{texts.seeInCode(from, to)}</Go>
              </p>
            ))}
            <p className="[overflow-wrap:anywhere]" translate="no">
              {path}
            </p>
            {found.map(({ first: from, last: to }) => (
              <GitHubLink
                key={from}
                url={githubUrl(data.model, path, from, to)}
                which={found.length > 1 ? texts.githubLines(from, to) : undefined}
              />
            ))}
            {callable && (
              <p>
                <span className="text-ink">
                  {texts.complexity} {formatNumber(complexity)}
                </span>
                <span className="block">{texts.complexityNote}</span>
              </p>
            )}
            <p>{texts.lineCount(total, formatNumber(total))}</p>
          </>
        }
      >
        <h2 className="sr-only">{texts.signature}</h2>
        <div className="space-y-1 rounded bg-leaf px-4 py-3">
          {declarations.map((declaration) => (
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
        {/* Aquí irá la explicación con IA (tarea 4.3). */}
        {written.map((each) => {
          const { declaration, doc: comment } = each;
          const reason = comment.deprecated;
          if (reason === null && !described(each)) return null;
          return (
            <div key={declaration.id} className="space-y-1">
              {overloads && written.length > 1 && <Signature declaration={declaration} />}
              {reason !== null && (
                <Notice kind="warning">
                  {texts.deprecated}
                  {reason && (
                    <>
                      {": "}
                      <InlineText text={reason} resolve={resolve} />
                    </>
                  )}
                </Notice>
              )}
              {described(each) && (
                <div className="text-lg leading-7">
                  {descriptionOf(comment) ? (
                    <Comment
                      text={descriptionOf(comment)}
                      resolve={resolve}
                      format={comment.format}
                    />
                  ) : (
                    <p>
                      <InheritedDoc format={comment.format} />
                    </p>
                  )}
                </div>
              )}
            </div>
          );
        })}
        {!written.some(described) && <p className="text-faded text-lg">{texts.undocumented}</p>}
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
                    <Comment
                      text={declaration.doc.returns}
                      resolve={resolve}
                      format={declaration.doc.format}
                    />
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
            <Comment key={text} text={text} resolve={resolve} format={format} />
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

      {examples.length > 0 && (
        <Passage title={texts.examples}>
          {examples.map((example) =>
            // Con vallas dentro, lo de fuera es un título o una explicación.
            hasFence(example) ? (
              <Comment key={example} text={example} resolve={resolve} format={format} />
            ) : (
              <pre key={example} className="code-sample" translate="no">
                {example}
              </pre>
            ),
          )}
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
                isEmpty(calledBy) ? (
                  <p>{texts.noCallersNote}</p>
                ) : (
                  isEmpty(symbol.calls) && <p>{texts.confidenceNote}</p>
                )
              }
            >
              {isEmpty(calledBy) ? (
                <p>{texts.noCallers}</p>
              ) : (
                <Calls id="calledBy" calls={calledBy} />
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
