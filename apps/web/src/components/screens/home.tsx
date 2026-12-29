"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  type ChangeEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { RepoRequest } from "../../input/github";
import {
  type DirectoryHandle,
  fromDirectoryHandle,
  fromFileList,
  fromGitHub,
  fromSample,
  fromZip,
  type InputErrorCode,
  isZipName,
  readDrop,
} from "../../input/sources";
import { viewHref } from "../../navigation/fragment";
import type { OpenSource } from "../../project/store";
import { projectStore, useProject, useRepo } from "../../project/use-project";
import { es } from "../../texts/es";
import { Button } from "../button";
import { Notice } from "../notice";
import { Progress } from "../progress";
import { formatSize } from "./format";
import { RepoForm } from "./repo-form";
import { SavedProjects } from "./saved-projects";
import { useHydrated } from "./use-hydrated";

const homeLink =
  "inline-flex min-h-11 items-center text-verdigris underline underline-offset-4 hover:decoration-2";

type PickerWindow = Window & { showDirectoryPicker?: () => Promise<DirectoryHandle> };

/** En el móvil `webkitdirectory` existe, pero no deja elegir una carpeta. */
function canPickFolder(): boolean {
  if ((window as PickerWindow).showDirectoryPicker) return true;
  return (
    "webkitdirectory" in HTMLInputElement.prototype &&
    !window.matchMedia("(pointer: coarse)").matches
  );
}

/** La hoja donde se suelta el proyecto: líneas numeradas, como el código que va a recibir. */
function Line({ number, children }: { number: number; children: ReactNode }) {
  return (
    <div className="drop-line">
      <span className="drop-number" aria-hidden="true">
        {number}
      </span>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

export function Home() {
  const state = useProject();
  const router = useRouter();
  const hydrated = useHydrated();
  const zipInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  /** Lo que no llega a abrir nada: el proyecto que ya hubiera se queda. */
  const [rejected, setRejected] = useState<InputErrorCode | "no-supported-files" | null>(null);
  const sheet = useRef<HTMLElement>(null);
  const zipButton = useRef<HTMLButtonElement>(null);
  const folderButton = useRef<HTMLButtonElement>(null);
  const sampleButton = useRef<HTMLButtonElement>(null);
  const retryButton = useRef<HTMLButtonElement>(null);
  const addressField = useRef<HTMLInputElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  /** Con la página recién cargada es `false` al pintar; al volver de otra pantalla, ya `true`. */
  const cameBack = useRef(hydrated);
  useLayoutEffect(() => {
    if (cameBack.current) title.current?.focus({ preventScroll: true });
  }, []);
  const { values, received, failure, arrived } = useRepo();

  const open = useCallback(
    async (source: OpenSource, read: Parameters<typeof projectStore.open>[1]) => {
      setRejected(null);
      if (!(await projectStore.open(source, read))) return;
      // Una descarga dura: si mientras tanto se ha ido a otra pantalla, no se la mueve.
      if (source === "github" && window.location.pathname !== "/") projectStore.markArrived();
      else router.push(`/proyecto${viewHref("revision")}`);
    },
    [router],
  );

  // Toda la página admite soltar, y así un archivo soltado nunca hace salir de ella.
  useEffect(() => {
    const hasFiles = (event: DragEvent) => event.dataTransfer?.types.includes("Files") ?? false;
    function dragOver(event: DragEvent) {
      if (!hasFiles(event)) return;
      event.preventDefault();
      setOver(true);
    }
    function dragLeave(event: DragEvent) {
      if (event.relatedTarget === null) setOver(false);
    }
    function drop(event: DragEvent) {
      if (!event.dataTransfer || !hasFiles(event)) return;
      event.preventDefault();
      setOver(false);
      const dropped = readDrop(event.dataTransfer);
      if (dropped) void open(dropped.source, dropped.read);
      else setRejected("unsupported-drop");
    }
    window.addEventListener("dragover", dragOver);
    window.addEventListener("dragleave", dragLeave);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragover", dragOver);
      window.removeEventListener("dragleave", dragLeave);
      window.removeEventListener("drop", drop);
    };
  }, [open]);

  function chooseFolder() {
    const picker = (window as PickerWindow).showDirectoryPicker;
    if (!picker) return folderInput.current?.click();
    picker.call(window).then(
      (handle) => open("folder", (signal) => fromDirectoryHandle(handle, signal)),
      (error: unknown) => {
        // Cerrar el selector no es un fallo.
        if (error instanceof DOMException && error.name === "AbortError") return;
        setRejected("folder-unreadable");
      },
    );
  }

  /** Vacía el campo, para poder elegir otra vez lo mismo. */
  function chosen(event: ChangeEvent<HTMLInputElement>): File[] {
    const files = [...(event.target.files ?? [])];
    event.target.value = "";
    return files;
  }

  function zipChosen(event: ChangeEvent<HTMLInputElement>) {
    const [file] = chosen(event);
    if (!file) return;
    if (!isZipName(file.name)) return setRejected("unsupported-drop");
    void open("zip", () => Promise.resolve(fromZip(file)));
  }

  function folderChosen(event: ChangeEvent<HTMLInputElement>) {
    const files = chosen(event);
    // Una carpeta vacía no trae ni su nombre.
    if (files.length === 0) return setRejected("no-supported-files");
    void open("folder", () => fromFileList(files));
  }

  function openRepo(request: RepoRequest) {
    void open("github", (signal, onBytes) => fromGitHub(request, signal, onBytes));
  }

  const openSample = () => void open("sample", fromSample);
  const opening = state.status === "opening" ? state.source : null;
  const error =
    state.status === "idle" && state.source !== "github" && !rejected ? state.error : null;

  // Al abrir se desmontan los botones y, si no sale bien, vuelven: el foco va detrás.
  const previous = useRef(opening);
  useEffect(() => {
    const source = previous.current;
    previous.current = opening;
    const at = document.activeElement;
    // Solo si no está en ningún sitio, en el título o donde lo dejó este efecto al abrir.
    const free = at === document.body || at === title.current || at === sheet.current;
    if (source === opening || !free) return;
    if (opening) return sheet.current?.focus();
    if (projectStore.getState().status !== "idle" && source !== "github") return;
    const button = {
      zip: zipButton,
      folder: folderButton,
      sample: sampleButton,
      github: addressField,
    };
    (retryButton.current ?? (source && button[source].current))?.focus();
  }, [opening]);

  return (
    <main className="mx-auto max-w-4xl px-4 py-8 min-[900px]:px-8 min-[900px]:py-16">
      <h1
        ref={title}
        tabIndex={-1}
        className="max-w-[18ch] font-medium text-[2rem] leading-10 min-[900px]:text-[3rem] min-[900px]:leading-[3.5rem]"
      >
        {es.home.title}
      </h1>
      <p className="mt-4 max-w-[36rem] text-lg leading-7">{es.home.lead}</p>
      <noscript>
        <p className="mt-4 font-semibold">{es.home.noScript}</p>
      </noscript>

      <div className="mt-8 space-y-3 empty:mt-8" aria-live="polite">
        {rejected && <Notice kind="error">{es.errors[rejected]}</Notice>}
        {arrived && state.status !== "idle" && state.status !== "opening" && (
          <p className="flex flex-wrap items-center gap-x-3">
            {es.home.repo.arrived}
            <Link
              href={`/proyecto${viewHref(
                state.status === "done" || state.status === "saved" ? "resumen" : "revision",
              )}`}
              className={homeLink}
            >
              {es.home.repo.seeProject}
            </Link>
          </p>
        )}
        {error && (
          <>
            <Notice kind="error">{es.errors[error.code]}</Notice>
            {error.code === "sample-failed" && (
              <Button ref={retryButton} onClick={openSample}>
                {es.home.retry}
              </Button>
            )}
          </>
        )}
      </div>
      {/* Está siempre, para que el lector de pantalla oiga lo que se le pone dentro. */}
      <p role="status" className="sr-only">
        {opening === "github" && received >= 1_000_000
          ? es.home.repo.downloaded(`${Math.floor(received / 1_000_000)} MB`)
          : opening && es.home.opening[opening]}
      </p>

      <div className="glossed mt-3">
        <section
          ref={sheet}
          tabIndex={-1}
          aria-label={es.home.dropLabel}
          className="drop-sheet"
          data-over={over || undefined}
          data-testid="drop-zone"
        >
          {opening ? (
            <Line number={1}>
              <div className="space-y-3">
                <Progress label={es.home.openingLabel}>
                  {opening === "github" && received > 0
                    ? es.home.repo.downloaded(formatSize(received).replace(" ", "\u00a0"))
                    : es.home.opening[opening]}
                </Progress>
                <Button onClick={() => projectStore.cancel()}>{es.home.cancel}</Button>
              </div>
            </Line>
          ) : (
            <>
              <Line number={1}>
                <p className="py-1.5 font-medium text-xl leading-8 min-[900px]:text-2xl">
                  {over ? es.home.dropActive : es.home.drop}
                </p>
              </Line>
              <Line number={2}>
                <div className="flex flex-wrap gap-3">
                  <Button
                    ref={zipButton}
                    variant="primary"
                    disabled={!hydrated}
                    onClick={() => zipInput.current?.click()}
                  >
                    {es.home.chooseZip}
                  </Button>
                  {hydrated && canPickFolder() && (
                    <Button ref={folderButton} onClick={chooseFolder}>
                      {es.home.chooseFolder}
                    </Button>
                  )}
                </div>
              </Line>
              <Line number={3}>
                <RepoForm
                  addressRef={addressField}
                  values={values}
                  onChange={projectStore.setRepoValues}
                  disabled={!hydrated}
                  error={failure && es.errors[failure.code]}
                  onSubmit={openRepo}
                />
              </Line>
              <Line number={4}>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="text-faded leading-11">{es.home.sampleLead}</span>
                  <button
                    ref={sampleButton}
                    type="button"
                    disabled={!hydrated}
                    onClick={openSample}
                    className="min-h-11 text-verdigris underline underline-offset-4 hover:decoration-2 disabled:text-faded"
                  >
                    {es.home.sample}
                  </button>
                </div>
              </Line>
            </>
          )}
        </section>
        <svg
          className="glossed-brace"
          viewBox="0 0 16 100"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path d="M1 1Q8 1 8 8V43Q8 50 15 50Q8 50 8 57V92Q8 99 1 99" />
        </svg>
        <svg
          className="glossed-brace-flat"
          viewBox="0 0 100 16"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path d="M1 1Q1 8 6 8H45Q50 8 50 15Q50 8 55 8H94Q99 8 99 1" />
        </svg>
        <p className="glossed-note">{es.home.privacy}</p>
      </div>

      <SavedProjects />

      <input
        ref={zipInput}
        type="file"
        accept=".zip,application/zip"
        onChange={zipChosen}
        hidden
        data-testid="zip-input"
      />
      <input
        ref={folderInput}
        type="file"
        multiple
        onChange={folderChosen}
        hidden
        data-testid="folder-input"
        {...{ webkitdirectory: "" }}
      />
    </main>
  );
}
