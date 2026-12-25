"use client";

/**
 * El botón de buscar y sus atajos. El buscador se descarga al abrirlo: la portada no lo
 * carga.
 */
import type { StoredProject } from "@glosa/engine";
import { type ComponentType, useCallback, useEffect, useRef, useState } from "react";
import { searchTexts } from "../texts/es-reference";
import { Button } from "./button";
import type { SearchDialogProps } from "./search-dialog";

/** Controles en los que pulsar una tecla no escribe nada. */
const SILENT = "[type=checkbox], [type=radio], [type=button], [type=submit], [type=reset]";

const writing = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || target.matches(`input:not(${SILENT}), textarea, select`));

export function Search({ project }: { project: StoredProject }) {
  const [open, setOpen] = useState(false);
  const [dialog, setDialog] = useState<ComponentType<SearchDialogProps> | "failed" | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  /** Donde estaba el foco al abrir. */
  const origin = useRef<HTMLElement | null>(null);

  // Con el proyecto abierto ya se descarga, para que buscar funcione también sin red.
  useEffect(() => {
    import("./search-dialog").catch(() => {});
  }, []);

  const show = useCallback(() => {
    origin.current =
      document.activeElement instanceof HTMLElement && document.activeElement !== document.body
        ? document.activeElement
        : button.current;
    setOpen(true);
    import("./search-dialog").then(
      (loaded) => setDialog(() => loaded.SearchDialog),
      () => setDialog("failed"),
    );
  }, []);

  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      const combo = (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k";
      const slash = event.key === "/" && !event.ctrlKey && !event.metaKey && !event.altKey;
      // `Ctrl+K` vale también desde un campo; `/` se escribe en él.
      if ((!combo && !(slash && !writing(event.target))) || event.isComposing) return;
      // Con otro panel modal abierto, no se apila.
      if (document.querySelector("dialog[open]")) return;
      event.preventDefault();
      show();
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [show]);

  const close = useCallback((followed: boolean) => {
    setOpen(false);
    // Al seguir un resultado, el foco va al título de lo que se abre.
    if (!followed) origin.current?.focus();
  }, []);

  const Dialog = dialog === "failed" ? null : dialog;
  return (
    <>
      <Button
        ref={button}
        aria-haspopup="dialog"
        aria-keyshortcuts="Control+K Meta+K /"
        onClick={show}
      >
        {searchTexts.open}
      </Button>
      {open && dialog === "failed" && (
        <p role="alert" className="text-sm">
          {searchTexts.failed}
        </p>
      )}
      {open && Dialog && <Dialog project={project} onClose={close} />}
    </>
  );
}
