"use client";

import type { DiagramGraph, DiagramLayout, renderMermaid as RenderMermaid } from "@glosa/engine";
import { useEffect, useRef, useState } from "react";
import { Button } from "../../components/button";
import { useKeepFocus } from "../../components/keep-focus";
import { Notice } from "../../components/notice";
import { CopyMarkdown } from "../../components/reference/copy";
import { formatNumber } from "../../components/screens/format";
import { saveFile } from "../../project/download";
import { diagramTexts as texts } from "../../texts/es-diagrams";
import { diagramFileName } from "./file-name";
import { slugOf } from "./params";
import { drawPng, type Theme } from "./png";

/** Dos pulsaciones seguidas dan un archivo. */
export const AGAIN_AFTER_MS = 1000;

const serials = new WeakMap<object, number>();
let lastSerial = 0;
/** Un número por objeto, para saber si lo que se pide es otra cosa. */
function serial(value: object | null) {
  if (!value) return 0;
  let found = serials.get(value);
  if (found === undefined) {
    lastSerial += 1;
    found = lastSerial;
    serials.set(value, found);
  }
  return found;
}

type Status = {
  /** De qué dibujo habla: con otro a la vista, ya no se enseña. */
  graph: DiagramGraph;
} & ({ text: string; failed?: false } | { text: string; failed: true; offerSvg?: boolean });

export function ExportPanel({
  graph,
  layout,
  name,
  origin,
}: {
  graph: DiagramGraph;
  /** `null`: sin colocar, y no hay imagen. */
  layout: DiagramLayout | null;
  /** El del proyecto. */
  name: string;
  /** La caja de la función de partida de un diagrama de llamadas, o `null`. */
  origin: string | null;
}) {
  const from = origin ?? undefined;
  const keep = useKeepFocus();
  const [theme, setTheme] = useState<Theme>("light");
  const [status, setStatus] = useState<Status | null>(null);
  const [render, setRender] = useState<typeof RenderMermaid | null>(null);
  const [noRender, setNoRender] = useState(false);
  /** Lo que se está preparando y cuándo acabó lo último de cada cosa. */
  const busy = useRef(new Set<string>());
  const done = useRef(new Map<string, number>());
  /** Solo la última petición pinta. */
  const asked = useRef(0);
  const slug = slugOf(graph.kind);
  const shown = status?.graph === graph ? status : null;

  // Copiar tiene que escribir dentro del gesto: el motor ya está descargado al pulsar.
  useEffect(() => {
    let alive = true;
    void import("@glosa/engine").then(
      ({ renderMermaid }) => alive && setRender(() => renderMermaid),
      () => alive && setNoRender(true),
    );
    return () => {
      alive = false;
    };
  }, []);

  function save(extension: string, type: string, bytes: Uint8Array) {
    const file = diagramFileName(name, slug, extension);
    saveFile(file, type, bytes);
    return file;
  }

  /**
   * Una descarga. Mientras se prepara, y un instante después, pedir lo mismo no hace otra; lo que ha
   * cambiado (dibujo o tema) sí.
   */
  async function once(
    what: string,
    work: (say: (status: { text: string }) => void) => Promise<void>,
    failure: { text: string; offerSvg?: boolean },
  ) {
    const key = `${what} ${serial(graph)} ${serial(layout)}`;
    const since = Date.now() - (done.current.get(key) ?? -AGAIN_AFTER_MS);
    if (busy.current.has(key) || since < AGAIN_AFTER_MS) return;
    busy.current.add(key);
    asked.current += 1;
    const mine = asked.current;
    const say = ({ text }: { text: string }) => {
      if (mine === asked.current) setStatus({ graph, text });
    };
    setStatus(null);
    try {
      await work(say);
      done.current.set(key, Date.now());
    } catch {
      if (mine === asked.current) setStatus({ graph, failed: true, ...failure });
    } finally {
      busy.current.delete(key);
    }
  }

  async function writeSvg(placed: DiagramLayout) {
    const { renderSvg } = await import("@glosa/engine");
    return renderSvg(graph, placed, {
      theme,
      title: `${texts.labels[graph.kind]}: ${name}`,
      origin: from,
    });
  }

  function svg() {
    if (!layout) return;
    void once(
      `svg ${theme}`,
      async (say) => {
        const written = await writeSvg(layout);
        const file = save("svg", "image/svg+xml", new TextEncoder().encode(written));
        say({ text: texts.saved(file) });
      },
      { text: texts.svgFailed },
    );
  }

  function png() {
    if (!layout) return;
    void once(
      `png ${theme}`,
      async (say) => {
        say({ text: texts.drawingPng });
        const drawn = await drawPng(await writeSvg(layout));
        const file = save("png", "image/png", drawn.bytes);
        const reduced = drawn.reduced
          ? ` ${texts.reduced(
              drawn.scale.toLocaleString("es", { maximumFractionDigits: 2 }),
              formatNumber(drawn.width),
              formatNumber(drawn.height),
            )}`
          : "";
        say({ text: `${texts.saved(file)}${reduced}` });
      },
      { text: texts.pngFailed, offerSvg: true },
    );
  }

  function mermaid() {
    void once(
      "mmd",
      async (say) => {
        const { renderMermaid } = await import("@glosa/engine");
        const bytes = new TextEncoder().encode(renderMermaid(graph, { origin: from }));
        say({ text: texts.saved(save("mmd", "text/plain", bytes)) });
      },
      { text: texts.mermaidFailed },
    );
  }

  return (
    <section className="space-y-3" data-focus-region {...keep}>
      <h2 className="font-semibold text-lg leading-7" tabIndex={-1} data-focus-home>
        {texts.takeAway}
      </h2>
      {layout && (
        <fieldset className="flex flex-wrap items-center gap-x-4">
          <legend className="sr-only">{texts.imageTheme}</legend>
          <span aria-hidden="true">{texts.imageTheme}</span>
          {(["light", "dark"] as const).map((one) => (
            <label key={one} className="dg-check">
              <input
                type="radio"
                name="tema-imagen"
                checked={theme === one}
                onChange={() => setTheme(one)}
              />
              {texts.themes[one]}
            </label>
          ))}
        </fieldset>
      )}
      <div className="flex flex-wrap items-start gap-2">
        {layout && (
          <>
            <Button onClick={svg}>{texts.downloadSvg}</Button>
            <Button onClick={png}>{texts.downloadPng}</Button>
          </>
        )}
        <Button onClick={mermaid}>{texts.downloadMermaid}</Button>
        {/* Con otro dibujo, «copiado» ya no es verdad. */}
        <CopyMarkdown
          key={serial(graph)}
          write={() => render?.(graph, { origin: from }) ?? null}
          label={texts.copyMermaid}
          done={texts.copiedMermaid}
        />
      </div>
      {/* Siempre presentes: una región que aparece ya con texto puede no anunciarse. */}
      <div role="status" className="[overflow-wrap:anywhere] empty:m-0">
        {shown && !shown.failed && shown.text}
      </div>
      <div role="alert" className="space-y-3 empty:m-0">
        {(shown?.failed || noRender) && (
          <>
            <Notice kind="error">{shown?.failed ? shown.text : texts.mermaidFailed}</Notice>
            {shown?.failed && shown.offerSvg && layout && (
              <Button onClick={svg}>{texts.downloadSvg}</Button>
            )}
          </>
        )}
      </div>
    </section>
  );
}
