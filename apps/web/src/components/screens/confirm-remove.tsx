"use client";

import { type ReactNode, useEffect, useRef } from "react";
import { es } from "../../texts/es";
import { Button } from "../button";

/**
 * La pregunta antes de borrar, en la propia página. Es el nombre del grupo, para que se oiga al
 * entrar el foco.
 */
export function ConfirmRemove({
  question,
  onCancel,
  onConfirm,
  cancel = es.saved.no,
  confirm = es.saved.yes,
}: {
  question: ReactNode;
  /** Las respuestas, cuando lo que se pierde no es un guardado. */
  cancel?: string;
  confirm?: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const safe = useRef<HTMLButtonElement>(null);
  // Una sola vez, al aparecer, y en lo que no destruye nada.
  useEffect(() => safe.current?.focus(), []);
  return (
    <fieldset className="min-w-0">
      <legend className="mb-3 [overflow-wrap:anywhere]">{question}</legend>
      <div className="flex flex-wrap gap-3">
        <Button ref={safe} onClick={onCancel}>
          {cancel}
        </Button>
        <Button onClick={onConfirm}>{confirm}</Button>
      </div>
    </fieldset>
  );
}
