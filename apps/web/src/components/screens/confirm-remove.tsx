"use client";

import { useEffect, useRef } from "react";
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
}: {
  question: string;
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
          {es.saved.no}
        </Button>
        <Button onClick={onConfirm}>{es.saved.yes}</Button>
      </div>
    </fieldset>
  );
}
