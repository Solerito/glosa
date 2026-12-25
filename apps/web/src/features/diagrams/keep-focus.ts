/**
 * El foco no acaba nunca en `body`: si desaparece lo que lo tenía, pasa a la marca
 * `data-focus-home` de la zona (`data-focus-region`) que quede más cerca y, si no, al título.
 *
 * Se usa en la pantalla y en cada componente que quita controles con su propio estado: lo que se
 * reparte en el elemento raíz de cada uno.
 */
import { type FocusEvent, useLayoutEffect, useRef } from "react";

export function useKeepFocus() {
  /** Lo que tiene el foco y, detrás, lo que lo contiene. */
  const held = useRef<Element[]>([]);
  // Tras cada pintado de quien lo usa.
  useLayoutEffect(() => {
    const [target] = held.current;
    if (!target || target.isConnected) return;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    const region = held.current.find(
      (one) => one.isConnected && one.hasAttribute("data-focus-region"),
    );
    const home =
      region?.querySelector<HTMLElement>("[data-focus-home]") ??
      document.querySelector<HTMLElement>("h1");
    held.current = [];
    home?.focus({ preventScroll: true });
  });
  return {
    onFocus: (event: FocusEvent) => {
      const chain: Element[] = [];
      for (let at: Element | null = event.target; at; at = at.parentElement) chain.push(at);
      held.current = chain;
    },
    onBlur: (event: FocusEvent) => {
      // Si se ha ido por su cuenta, ya no hay que devolverlo.
      if (event.target.isConnected && document.activeElement !== event.target) held.current = [];
    },
  };
}
