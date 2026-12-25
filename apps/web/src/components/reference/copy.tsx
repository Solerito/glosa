"use client";

import { useEffect, useId, useRef, useState } from "react";
import { copyTexts } from "../../texts/es-reference";
import { Button } from "../button";

const texts = copyTexts;
/** Si el portapapeles no contesta en este tiempo, se copia a mano. */
export const ANSWER_MS = 2000;

/** `text`: el navegador no ha dejado copiar y se enseña para hacerlo a mano. */
type Result = "idle" | "copied" | { text: string };

function ByHand({ text }: { text: string }) {
  const field = useRef<HTMLTextAreaElement>(null);
  const id = useId();
  useEffect(() => {
    field.current?.focus();
    field.current?.select();
  }, []);
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block">
        {texts.failed}
      </label>
      <textarea
        ref={field}
        id={id}
        readOnly
        rows={8}
        value={text}
        className="field block py-2 text-sm"
        translate="no"
        spellCheck={false}
      />
    </div>
  );
}

/** Copia una parte del Markdown. `write` corre dentro del gesto: sin él no dejan copiar. */
export function CopyMarkdown({
  write,
  label = texts.button,
  done = texts.done,
}: {
  write: () => string | null;
  label?: string;
  done?: string;
}) {
  const [result, setResult] = useState<Result>("idle");
  /** El plazo de la copia en curso: solo ella puede pintar. */
  const waiting = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(
    () => () => {
      clearTimeout(waiting.current);
      waiting.current = undefined;
    },
    [],
  );

  function copy() {
    const text = write();
    if (text === null) return;
    // Vacía primero, para que repetirlo se vuelva a oír.
    setResult("idle");
    clearTimeout(waiting.current);
    const byHand = () => setResult({ text });
    const timer = setTimeout(() => answer(byHand), ANSWER_MS);
    waiting.current = timer;
    // Lo que llegue tarde, o de una pulsación anterior, no pisa nada.
    function answer(show: () => void) {
      if (waiting.current !== timer) return;
      clearTimeout(timer);
      waiting.current = undefined;
      show();
    }
    try {
      navigator.clipboard.writeText(text).then(
        () => answer(() => setResult("copied")),
        () => answer(byHand),
      );
    } catch {
      // Sin `clipboard`: fuera de una página segura no existe.
      answer(byHand);
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-4">
        <Button onClick={copy}>{label}</Button>
        <p role="status">{result === "copied" && done}</p>
      </div>
      {typeof result === "object" && <ByHand text={result.text} />}
    </div>
  );
}
