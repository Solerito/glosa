"use client";

import Link from "next/link";
import {
  type MouseEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { followViewLink } from "../navigation/fragment";
import { es } from "../texts/es";
import { shellTexts } from "../texts/es-shell";
import { barClass, brandClass } from "./brand-bar";
import { Button } from "./button";
import { type IndexContent, IndexNav } from "./index-nav";

export interface Section {
  label: string;
  href: string;
  current?: boolean;
}

const sectionLink =
  "flex min-h-11 items-center underline-offset-8 hover:underline aria-[current]:font-semibold aria-[current]:underline aria-[current]:decoration-2";

/**
 * Enfoca el contenido sin tocar el fragmento de la URL, que puede guardar el estado de la
 * aplicación.
 */
function focusContent(): boolean {
  const content = document.getElementById("contenido");
  if (!content) return false;
  content.tabIndex = -1;
  content.focus({ preventScroll: true });
  content.scrollIntoView();
  return true;
}

/**
 * El título de la vista a la que se va. Mientras se carga, el contenido: el título toma el foco al
 * salir.
 */
function focusTitle() {
  const content = document.getElementById("contenido");
  const target = content?.querySelector<HTMLElement>("h1") ?? content;
  if (!target) return;
  target.tabIndex = -1;
  target.focus({ preventScroll: true });
}

/** Soltar un archivo aquí no abre nada, y tampoco saca de la página. */
export function useIgnoreDrops(enabled = true) {
  useEffect(() => {
    if (!enabled) return;
    const ignore = (event: DragEvent) => {
      if (event.dataTransfer?.types.includes("Files")) event.preventDefault();
    };
    window.addEventListener("dragover", ignore);
    window.addEventListener("drop", ignore);
    return () => {
      window.removeEventListener("dragover", ignore);
      window.removeEventListener("drop", ignore);
    };
  }, [enabled]);
}

/**
 * Cabecera. Por debajo de 900 px las secciones y el índice van en un panel. `dialog` modal ya
 * cierra con Escape y encierra el foco.
 */
export function Header({
  homeHref,
  sections = [],
  index,
  action,
  tools,
  privacy = false,
  ignoreDrops = false,
}: {
  /** Sin él, el nombre no es un enlace. */
  homeHref?: string;
  sections?: Section[];
  index?: IndexContent;
  action?: ReactNode;
  /** A la vista a cualquier ancho. */
  tools?: ReactNode;
  /** El enlace a la privacidad; por debajo de 900 px, dentro del panel si lo hay. */
  privacy?: boolean;
  /** Para las páginas que no abren archivos: la de «no existe» no puede usar el `hook`. */
  ignoreDrops?: boolean;
}) {
  useIgnoreDrops(ignoreDrops);
  const [open, setOpen] = useState(false);
  const panel = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const brandNode = useRef<HTMLAnchorElement>(null);
  const bar = useRef<HTMLElement>(null);
  /** Este cierre no devuelve el foco al botón: se ha seguido un enlace o el botón ya no se ve. */
  const leaving = useRef(false);
  const hasPanel = sections.length > 0 || index !== undefined;

  // Se abre con el contenido ya pintado, para que el foco entre en él.
  useLayoutEffect(() => {
    if (open) panel.current?.showModal();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const wide = window.matchMedia("(min-width: 900px)");
    function widen() {
      if (!wide.matches) return;
      leaving.current = true;
      panel.current?.close();
      // En escritorio no hay botón: el foco pasa a la sección actual de la barra, o a lo que haya.
      const target =
        bar.current?.querySelector<HTMLElement>("a[aria-current]") ??
        bar.current?.querySelector<HTMLElement>("a") ??
        brandNode.current;
      if (target) target.focus();
      else focusContent();
    }
    wide.addEventListener("change", widen);
    return () => wide.removeEventListener("change", widen);
  }, [open]);

  const close = () => panel.current?.close();

  function follow() {
    leaving.current = true;
    close();
    // `close` devuelve el foco por su cuenta; se quita para que siga al destino del enlace.
    opener.current?.blur();
    // Con el panel abierto el título no puede tomarlo, y a la sección en la que ya se está no le
    // sale ninguno nuevo. Con el destino ya pintado, se le da.
    requestAnimationFrame(focusTitle);
  }

  function skip(event: MouseEvent) {
    if (focusContent()) event.preventDefault();
  }

  // Sin precarga: su código no hace falta hasta que se pide.
  const privacyLink = (className: string, onNavigate?: () => void) => (
    <Link
      href="/privacidad"
      prefetch={false}
      className={`${sectionLink} ${className}`}
      onClick={onNavigate}
    >
      {es.privacy.section}
    </Link>
  );

  const brandLink = `${brandClass} underline-offset-8 hover:underline`;
  const links = (onNavigate?: () => void) =>
    sections.map(({ label, href, current }) => (
      <li key={href}>
        <a
          href={href}
          aria-current={current ? "page" : undefined}
          className={sectionLink}
          onClick={(event) => {
            followViewLink(event);
            onNavigate?.();
          }}
        >
          {label}
        </a>
      </li>
    ));

  return (
    <header className={barClass}>
      {hasPanel && (
        // biome-ignore lint/a11y/useValidAnchor: es un enlace de verdad; el `onClick` solo cuida el fragmento.
        <a
          href="#contenido"
          onClick={skip}
          className="sr-only focus:not-sr-only focus:flex focus:min-h-11 focus:items-center focus:underline"
        >
          {es.header.skip}
        </a>
      )}
      {homeHref ? (
        <Link ref={brandNode} href={homeHref} className={brandLink} translate="no">
          {shellTexts.brand}
        </Link>
      ) : (
        <span className={brandClass} translate="no">
          {shellTexts.brand}
        </span>
      )}
      {sections.length > 0 && (
        <nav ref={bar} aria-label={es.header.sections} className="hidden flex-1 min-[900px]:block">
          <ul className="flex flex-wrap gap-x-7">{links()}</ul>
        </nav>
      )}
      {privacy && privacyLink(hasPanel ? "ml-auto hidden min-[900px]:flex" : "ml-auto")}
      {action && <div className="ml-auto hidden min-[900px]:block">{action}</div>}
      {tools && <div className="ml-auto">{tools}</div>}
      {hasPanel && (
        <>
          <Button
            ref={opener}
            className={tools ? "min-[900px]:hidden" : "ml-auto min-[900px]:hidden"}
            aria-expanded={open}
            aria-haspopup="dialog"
            onClick={() => setOpen(true)}
          >
            {es.header.index}
          </Button>
          <dialog
            ref={panel}
            aria-label={es.header.index}
            className="m-0 ml-auto h-dvh max-h-none w-[min(20rem,100%)] overflow-y-auto overscroll-contain border-ink border-l bg-paper p-4 text-ink backdrop:bg-ink/40 dark:backdrop:bg-paper/70"
            onClose={() => {
              setOpen(false);
              // Con Escape o «Cerrar». WebKit no enfoca un botón al pulsarlo: sin esto, el foco
              // no vuelve.
              if (!leaving.current) opener.current?.focus();
              leaving.current = false;
            }}
          >
            {open && (
              <div className="space-y-4">
                <Button onClick={close}>{es.header.close}</Button>
                {sections.length > 0 && (
                  <nav aria-label={es.header.sections}>
                    <ul>{links(follow)}</ul>
                  </nav>
                )}
                {index && <IndexNav {...index} onNavigate={follow} />}
                {action}
                {privacy && privacyLink("", follow)}
              </div>
            )}
          </dialog>
        </>
      )}
    </header>
  );
}
