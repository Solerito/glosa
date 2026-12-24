import { useEffect, useRef, useState } from "react";

/**
 * Una lista que se enseña por tandas. Con la última desaparece el botón de «Ver más»: el foco pasa
 * entonces a lo primero que acaba de salir.
 */
export function useReveal<List extends HTMLElement>(total: number, page: number) {
  const [shown, setShown] = useState(page);
  const list = useRef<List>(null);
  const landing = useRef<number | null>(null);

  useEffect(() => {
    if (landing.current === null || shown <= landing.current) return;
    const item = list.current?.children[landing.current] as HTMLElement | undefined;
    landing.current = null;
    if (!item) return;
    const control = item.querySelector<HTMLElement>("button, input, summary");
    if (!control) item.tabIndex = -1;
    (control ?? item).focus();
  }, [shown]);

  function more() {
    if (total - shown <= page) landing.current = shown;
    setShown(shown + page);
  }

  return { list, shown, left: total - shown, more };
}
