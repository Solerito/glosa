"use client";

import { useLayoutEffect } from "react";
import { projectTexts } from "../../texts/es-project";

/**
 * Cambia el título que pone Next, sin crear otro: al cambiar de página hay un
 * instante sin `<title>`, y asignar `document.title` entonces deja uno suelto que
 * tapa el de las páginas siguientes.
 */
export function usePageTitle(title: string): void {
  useLayoutEffect(() => {
    const apply = () => {
      if (document.querySelector("title") && document.title !== title) document.title = title;
    };
    apply();
    const observer = new MutationObserver(apply);
    observer.observe(document.head, { childList: true });
    return () => {
      observer.disconnect();
      // Si ya no es el nuestro, es el de la página a la que se va.
      if (document.title === title) document.title = projectTexts.metaTitle;
    };
  }, [title]);
}
