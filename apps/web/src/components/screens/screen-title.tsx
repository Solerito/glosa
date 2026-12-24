"use client";

import { type ReactNode, useLayoutEffect, useRef } from "react";

/** El título de una vista: recibe el foco al aparecer. */
export function ScreenTitle({ children }: { children: ReactNode }) {
  const title = useRef<HTMLHeadingElement>(null);
  // Antes de pintar: si llegara después, le quitaría el foco a lo que ya se pueda pulsar.
  // Sin desplazar: la posición de la página la pone la navegación.
  useLayoutEffect(() => title.current?.focus({ preventScroll: true }), []);
  return (
    <h1 ref={title} tabIndex={-1} className="font-medium text-[2rem] leading-10">
      {children}
    </h1>
  );
}
