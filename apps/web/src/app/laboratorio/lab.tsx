"use client";

import { type ChangeEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { es } from "../../texts/es";
import { createBrowserSupervisor } from "../../worker/browser";
import { grammarFor, type Selection, selectFiles } from "../../worker/files";
import { DEFAULT_LIMITS } from "../../worker/limits";
import type { JobReport, SkipReason } from "../../worker/report";
import type { Progress, Supervisor } from "../../worker/supervisor";
import { type Responsiveness, startMonitor } from "./monitor";

const texts = es.lab;
/** Menos de los 250 ms que pide el plan, sin pintar en cada archivo. */
const PROGRESS_MS = 200;
const LIST_LIMIT = 100;

interface Cancellation {
  doneAtCancel: number;
  uiMs: number | null;
  workerReadyMs: number | null;
}

interface Result {
  run: number;
  report: JobReport;
  ignored: number;
  /** `null` mientras se cierra la medida. */
  responsiveness: Responsiveness | null;
}

const button =
  "rounded border border-ink px-4 py-2 font-semibold disabled:border-faded disabled:text-faded";
const input =
  "block w-full text-faded file:mr-3 file:rounded file:border file:border-ink file:bg-leaf file:px-3 file:py-2 file:text-ink";

const seconds = (ms: number) =>
  `${(ms / 1000).toLocaleString("es", { maximumFractionDigits: 2 })} s`;
const millis = (ms: number) => `${ms.toLocaleString("es", { maximumFractionDigits: 1 })} ms`;
const decimal = (value: number) => value.toLocaleString("es", { maximumFractionDigits: 2 });
const size = (bytes: number) =>
  bytes < 1_000_000 ? `${decimal(bytes / 1000)} kB` : `${decimal(bytes / 1_000_000)} MB`;

export function Lab() {
  const supervisor = useRef<Supervisor>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [cancellation, setCancellation] = useState<Cancellation | null>(null);
  const cancelledAt = useRef<number | null>(null);
  const runs = useRef(0);
  /** Cambia al analizar o al elegir otros archivos: una medida anterior ya no se pinta. */
  const generation = useRef(0);
  const running = progress !== null;
  const analyzeButton = useRef<HTMLButtonElement>(null);
  const cancelledRun = result?.report.status === "cancelled" ? result.run : null;
  /** Solo cuentan para el límite los que se llegarían a analizar. */
  const overLimit = useMemo(() => {
    const { maxFiles, maxFileBytes } = DEFAULT_LIMITS;
    const accepted = selection?.files.filter(
      ({ path, size }) => size <= maxFileBytes && grammarFor(path),
    );
    return (accepted?.length ?? 0) > maxFiles;
  }, [selection]);

  useEffect(() => {
    const created = createBrowserSupervisor();
    supervisor.current = created;
    return () => created.dispose();
  }, []);

  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => {
      const next = supervisor.current?.progress();
      // Sobre `null` no se escribe: un tic tardío dejaría la interfaz «analizando» para siempre.
      if (next) setProgress((current) => current && next);
    }, PROGRESS_MS);
    return () => clearInterval(timer);
  }, [running]);

  // «Interfaz lista»: el primer fotograma después de pintar el resultado de cancelar.
  useEffect(() => {
    const start = cancelledAt.current;
    if (result?.report.status !== "cancelled" || start === null) return;
    cancelledAt.current = null;
    requestAnimationFrame(() => {
      const uiMs = performance.now() - start;
      setCancellation((current) => current && { ...current, uiMs });
    });
  }, [result]);

  // «Cancelar» se deshabilita con el foco puesto y este caería en `body`: pasa a «Analizar».
  useLayoutEffect(() => {
    if (cancelledRun !== null) analyzeButton.current?.focus();
  }, [cancelledRun]);

  function choose(event: ChangeEvent<HTMLInputElement>) {
    const { files } = event.currentTarget;
    if (!files || files.length === 0) return;
    setSelection(selectFiles(files));
    generation.current += 1;
    setResult(null);
    setCancellation(null);
    // Para poder volver a elegir lo mismo.
    event.currentTarget.value = "";
  }

  async function analyze() {
    const active = supervisor.current;
    if (!active || !selection) return;
    runs.current += 1;
    const run = runs.current;
    generation.current += 1;
    const mine = generation.current;
    const stop = startMonitor();
    setResult(null);
    setCancellation(null);
    const pending = active.analyze(selection.files);
    setProgress(active.progress());
    const report = await pending;
    const finished: Result = { run, report, ignored: selection.ignored, responsiveness: null };
    setProgress(null);
    setResult(finished);
    // Se mide también el pintado del resultado: dos fotogramas y después se cierra la medida.
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const responsiveness = await stop();
    if (generation.current === mine) setResult({ ...finished, responsiveness });
  }

  function cancel() {
    const active = supervisor.current;
    if (!active) return;
    const start = performance.now();
    const doneAtCancel = active.progress().done;
    cancelledAt.current = start;
    active.cancel();
    setCancellation({ doneAtCancel, uiMs: null, workerReadyMs: null });
    setProgress(null);
    active.whenReady().then((ready) => {
      if (!ready) return;
      const workerReadyMs = performance.now() - start;
      setCancellation((current) => current && { ...current, workerReadyMs });
    });
  }

  let status: string = selection ? texts.selected(selection.files.length) : texts.empty;
  if (progress) {
    // Por cuartos: anunciar cada archivo taparía todo lo demás a un lector de pantalla.
    const quarter = progress.total ? Math.floor((4 * progress.done) / progress.total) * 25 : 0;
    status = texts.running(quarter);
  } else if (result) {
    status = texts.finished[result.report.status];
  }

  return (
    <main className="mx-auto max-w-3xl space-y-6 px-5 py-10">
      <h1 className="font-serif text-3xl">{texts.title}</h1>
      <p className="leading-relaxed text-faded">{texts.lead}</p>

      <div className="space-y-4">
        <label className="block space-y-1">
          <span className="font-semibold">{texts.chooseFolder}</span>
          <input
            type="file"
            className={input}
            data-testid="folder"
            webkitdirectory=""
            disabled={running}
            onChange={choose}
          />
        </label>
        <label className="block space-y-1">
          <span className="font-semibold">{texts.chooseFiles}</span>
          <input
            type="file"
            className={input}
            data-testid="files"
            multiple
            disabled={running}
            onChange={choose}
          />
        </label>
        <div className="flex flex-wrap gap-3">
          <button
            ref={analyzeButton}
            type="button"
            className={button}
            disabled={!selection || running}
            onClick={analyze}
          >
            {texts.analyze}
          </button>
          <button type="button" className={button} disabled={!running} onClick={cancel}>
            {texts.cancel}
          </button>
        </div>
      </div>

      <div className="space-y-2">
        {/* Con el corte y el error dentro, el lector de pantalla los dice junto al estado. */}
        <div role="status" className="space-y-2">
          <p className="font-semibold">{status}</p>
          {result?.report.error && (
            <p className="text-minium">{texts.fatal[result.report.error]}</p>
          )}
          {result?.report.truncated && <p className="text-minium">{texts.truncated}</p>}
        </div>
        {selection && selection.ignored > 0 && <p>{texts.ignored(selection.ignored)}</p>}
        {overLimit && <p className="text-minium">{texts.tooMany(DEFAULT_LIMITS.maxFiles)}</p>}
        {progress && (
          <>
            <progress
              className="w-full accent-verdigris"
              aria-label={texts.progressLabel}
              max={Math.max(1, progress.total)}
              value={progress.done}
            />
            <p className="text-faded">
              {texts.progress(progress.done, progress.total, seconds(progress.elapsedMs))}
            </p>
          </>
        )}
      </div>

      {cancellation && (
        <p data-testid="lab-cancel" data-json={JSON.stringify(cancellation)}>
          {texts.cancelled(
            cancellation.uiMs === null ? texts.pending : millis(cancellation.uiMs),
            cancellation.workerReadyMs === null
              ? texts.pending
              : millis(cancellation.workerReadyMs),
          )}
        </p>
      )}

      {result && <Report result={result} />}
    </main>
  );
}

function Report({ result }: { result: Result }) {
  const { report, ignored, responsiveness } = result;
  const skipped = Object.entries(report.skipped) as [SkipReason, number][];
  const rows: [string, string][] = [
    [texts.rows.files, `${report.analyzed} / ${report.files}`],
    [texts.rows.ignored, String(ignored)],
    [texts.rows.bytes, size(report.bytes)],
    [texts.rows.total, seconds(report.totalMs)],
    [
      texts.rows.workerStart,
      report.workerStartMs === null ? texts.alreadyStarted : millis(report.workerStartMs),
    ],
    [
      texts.rows.load,
      Object.entries(report.loadMs)
        .map(([grammar, ms]) => `${grammar} ${millis(ms)}`)
        .join(", ") || texts.alreadyLoaded,
    ],
    [texts.rows.read, millis(report.readMs)],
    [texts.rows.parse, millis(report.parseMs)],
    [texts.rows.walk, millis(report.walkMs)],
    [
      texts.rows.speed,
      texts.speed(decimal(report.filesPerSecond), decimal(report.megabytesPerSecond)),
    ],
    [texts.rows.errors, texts.errors(report.filesWithErrors, report.errorNodes)],
    [texts.rows.restarts, String(report.restarts)],
  ];
  if (responsiveness?.kind === "longtask") {
    const { count, maxMs } = responsiveness;
    rows.push([texts.rows.longTasks, texts.longTasks(count, millis(maxMs))]);
  } else if (responsiveness) {
    rows.push([texts.rows.maxGap, millis(responsiveness.maxGapMs)]);
  }

  return (
    <section className="space-y-4" aria-labelledby="lab-results">
      <h2 id="lab-results" className="font-serif text-2xl">
        {texts.results}
      </h2>
      {report.status === "done" && (report.skipped.unsupported ?? 0) === report.files && (
        <p>{texts.nothing}</p>
      )}

      <dl className="rounded bg-leaf p-4">
        {rows.map(([term, value]) => (
          <div key={term} className="flex flex-wrap justify-between gap-x-4 py-1">
            <dt className="text-faded">{term}</dt>
            <dd className="break-all">{value}</dd>
          </div>
        ))}
      </dl>

      {Object.keys(report.grammars).length > 0 && (
        <>
          <h3 className="font-serif text-xl">{texts.slowest}</h3>
          <ul className="space-y-1">
            {Object.entries(report.grammars).map(([grammar, stats]) => (
              <li key={grammar} className="break-all">
                {texts.slowestFile(grammar, stats.slowest.path, millis(stats.slowest.ms))}
              </li>
            ))}
          </ul>
        </>
      )}

      {skipped.length > 0 && (
        <>
          <h3 className="font-serif text-xl">{texts.skipped}</h3>
          <ul>
            {skipped.map(([reason, count]) => (
              <li key={reason}>{texts.skippedCount(texts.reasons[reason], count)}</li>
            ))}
          </ul>
          <ul className="space-y-1 text-faded">
            {report.diagnostics.slice(0, LIST_LIMIT).map(({ path, reason }, index) => (
              // Puede haber dos archivos sueltos con el mismo nombre.
              // biome-ignore lint/suspicious/noArrayIndexKey: la lista no cambia.
              <li key={index} className="break-all">
                {path}: {texts.reasons[reason]}
              </li>
            ))}
          </ul>
          {report.diagnostics.length > LIST_LIMIT && (
            <p>{texts.more(report.diagnostics.length - LIST_LIMIT)}</p>
          )}
        </>
      )}

      <details>
        <summary className="cursor-pointer font-semibold">{texts.json}</summary>
        <pre
          className="mt-2 max-h-96 overflow-auto rounded bg-leaf p-3 text-sm"
          data-testid="lab-report"
          data-run={responsiveness ? result.run : undefined}
          // biome-ignore lint/a11y/noNoninteractiveTabindex: con desplazamiento, se recorre con teclado.
          tabIndex={0}
        >
          {JSON.stringify(
            { ...result, report: { ...report, diagnostics: report.diagnostics.slice(0, 200) } },
            null,
            1,
          )}
        </pre>
      </details>
    </section>
  );
}
