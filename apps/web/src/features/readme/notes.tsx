"use client";

/** Lo que se apunta al margen de una sección: de dónde sale cada dato y qué falta. */
import type { ReadmeSection, SourceRef } from "@glosa/engine";
import { Button } from "../../components/button";
import { formatNumber } from "../../components/screens/format";
import { useReveal } from "../../components/screens/use-reveal";
import { readmeTexts } from "../../texts/es-readme";

const texts = readmeTexts;
const PAGE = 8;

function place({ path, span }: SourceRef): string {
  return span.startLine === span.endLine
    ? texts.line(path, span.startLine)
    : texts.lines(path, span.startLine, span.endLine);
}

export function SectionNotes({ section, edited }: { section: ReadmeSection; edited: boolean }) {
  const { data, pending, omitted } = section;
  const { list, shown, left, more } = useReveal<HTMLUListElement>(data.length, PAGE);
  return (
    <>
      {edited ? (
        <p className="text-ink">{data.length > 0 ? texts.edited : texts.editedPlain}</p>
      ) : (
        <p>{data.length > 0 ? texts.data : texts.noSources}</p>
      )}
      {data.length > 0 && (
        <ul ref={list} className="space-y-2">
          {data.slice(0, shown).map(({ text, sources, conflict }) => (
            <li key={JSON.stringify([text, conflict])} className="[overflow-wrap:anywhere]">
              <span className="text-ink" translate="no">
                {text}
              </span>
              {conflict && <strong className="block text-minium">{texts.conflict}</strong>}
              {sources.slice(0, 3).map((source) => (
                <span
                  key={`${source.path}:${source.span.startOffset}:${source.span.endOffset}`}
                  className="block font-mono text-xs"
                  translate="no"
                >
                  {place(source)}
                </span>
              ))}
              {sources.length > 3 && (
                <details>
                  <summary className="cursor-pointer py-3 text-verdigris">
                    {texts.moreSources(sources.length - 3)}
                  </summary>
                  {sources.slice(3).map((source) => (
                    <span
                      key={`${source.path}:${source.span.startOffset}:${source.span.endOffset}`}
                      className="block font-mono text-xs"
                      translate="no"
                    >
                      {place(source)}
                    </span>
                  ))}
                </details>
              )}
            </li>
          ))}
        </ul>
      )}
      {left > 0 && (
        <Button variant="quiet" onClick={more}>
          {texts.more(formatNumber(left))}
        </Button>
      )}
      {/* Con el texto cambiado, lo que faltaba ya no se sabe si falta. */}
      {!edited &&
        pending.map((what) => (
          <p key={what} className="[overflow-wrap:anywhere]">
            <strong className="text-ink">{texts.missing}</strong> {what}
          </p>
        ))}
      {!edited && omitted > 0 && <p>{texts.omitted(omitted)}</p>}
    </>
  );
}
