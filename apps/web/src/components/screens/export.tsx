"use client";

import type { StoredProject } from "@glosa/engine";
import { useEffect, useRef } from "react";
import { useZipReadme, type ZipReadme, ZipReadmeOption } from "../../features/readme/in-zip";
import type { ExportState } from "../../project/store";
import { projectStore, useExport } from "../../project/use-project";
import { exportTexts } from "../../texts/es-export";
import { Button } from "../button";
import { Notice } from "../notice";
import { Progress } from "../progress";
import { Passage } from "../reference/parts";
import { formatNumber } from "./format";
import { useReference } from "./reference";
import { ScreenTitle } from "./screen-title";
import { usePageTitle } from "./use-page-title";

const texts = exportTexts;
/** Desde aquí se avisa de que tarda: con 5.000 módulos son unos segundos. */
export const LARGE_MODULES = 1000;
export const LARGE_SYMBOLS = 20_000;
const WAITING =
  "aria-disabled:cursor-not-allowed aria-disabled:border-dashed aria-disabled:border-faded aria-disabled:text-faded";

function Entry({ name, what }: { name: string; what: string }) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-4 py-1.5">
      <dt className="w-36 max-w-full flex-none font-mono text-sm" translate="no">
        {name}
      </dt>
      <dd className="min-w-0 flex-[1_1_12rem]">{what}</dd>
    </div>
  );
}

/** El zip como un listado: los mismos nombres que se encontrarán al abrirlo. */
function Contents({
  project,
  modules,
  readme,
}: {
  project: StoredProject;
  modules: number;
  readme: ZipReadme;
}) {
  return (
    <dl className="rounded bg-leaf px-4 py-2">
      <Entry name="indice.md" what={texts.indexPage} />
      {readme.listed && <Entry name="README.md" what={texts.readmePage[readme.kind]} />}
      <Entry name="cobertura.md" what={texts.coveragePage} />
      {project.model.endpoints.length > 0 && (
        <Entry name="endpoints.md" what={texts.endpointsPage} />
      )}
      {modules > 0 && (
        <Entry name="modulos/" what={texts.modulePages(modules, formatNumber(modules))} />
      )}
    </dl>
  );
}

function Download({ readme, state }: { readme: ZipReadme; state: ExportState }) {
  const button = useRef<HTMLButtonElement>(null);
  const working = state.status === "working";
  const failed = state.status === "failed";

  // «Cancelar» desaparece al acabar: el foco no se queda en ningún sitio.
  const was = useRef(working);
  useEffect(() => {
    if (was.current && !working && document.activeElement === document.body) {
      button.current?.focus({ preventScroll: true });
    }
    was.current = working;
  }, [working]);

  return (
    <div className="space-y-4">
      <div>
        {/* Siempre en la página, para que el fallo se anuncie al aparecer. */}
        <div role="alert">
          {failed && (
            <div className="pb-4">
              <Notice kind="error">{texts.failed}</Notice>
            </div>
          )}
        </div>
        {/* Uno solo, que no se desmonta ni se apaga con `disabled`: así no pierde el foco. */}
        <Button
          ref={button}
          variant={working || failed || !readme.ready ? "secondary" : "primary"}
          aria-disabled={working || !readme.ready || undefined}
          // Con el zip en marcha ya se ve el progreso; sin el README, que se vea que no actúa.
          className={readme.ready ? undefined : WAITING}
          onClick={(event) => {
            // El segundo de un doble clic no: con el zip ya listo bajaría dos veces.
            if (event.detail > 1 || !readme.ready) return;
            void projectStore.exportDocs(readme.read());
          }}
        >
          {failed ? texts.retry : texts.download}
        </Button>
      </div>
      <p role="status" className="[overflow-wrap:anywhere] empty:hidden">
        {working && <span className="sr-only">{texts.preparing}</span>}
        {state.status === "done" && (
          <>
            {texts.done} <span translate="no">{state.fileName}</span>
          </>
        )}
      </p>
      {state.status === "working" && (
        <div className="max-w-md space-y-3">
          <Progress
            label={texts.progressLabel}
            value={state.total > 0 ? state.done : undefined}
            max={state.total > 0 ? state.total : undefined}
          >
            {state.total > 0
              ? texts.count(formatNumber(state.done), formatNumber(state.total))
              : texts.preparing}
          </Progress>
          <Button onClick={() => projectStore.cancelExport()}>{texts.cancel}</Button>
        </div>
      )}
    </div>
  );
}

export function Export({ project, target }: { project: StoredProject; target: string | null }) {
  const readme = useZipReadme(project, target);
  const exported = useExport();
  const { data, failed, retry } = useReference(project);
  const { name, symbols } = project.model;
  usePageTitle(texts.metaTitle);
  const files = [...(data?.files.values() ?? [])];
  const modules = files.filter(({ module }) => module !== null).length;

  return (
    <div className="@container space-y-8">
      <header className="space-y-2">
        <ScreenTitle>{texts.title}</ScreenTitle>
        <p className="break-all text-faded text-lg" translate="no">
          {name}
        </p>
      </header>
      <Passage
        note={
          <>
            <p>{texts.secrets}</p>
            {readme.listed && <p>{texts.ownSecrets}</p>}
          </>
        }
      >
        <p>{texts.lead}</p>
        <h2 className="pt-2 font-semibold text-lg leading-7">{texts.contents}</h2>
        {data ? (
          <>
            <Contents project={project} modules={modules} readme={readme} />
            {modules === 0 && <p>{texts.noModulePages}</p>}
          </>
        ) : failed ? (
          <div className="space-y-3">
            <Notice kind="error">{texts.countFailed}</Notice>
            <Button onClick={retry}>{texts.retry}</Button>
          </div>
        ) : (
          <Progress label={texts.countingLabel}>{texts.counting}</Progress>
        )}
      </Passage>
      {(modules >= LARGE_MODULES || symbols.length >= LARGE_SYMBOLS) && (
        <Notice kind="warning">{texts.large}</Notice>
      )}
      <ZipReadmeOption readme={readme} busy={exported.status === "working"} />
      <Download readme={readme} state={exported} />
    </div>
  );
}
