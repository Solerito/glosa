"use client";

import { type ReactNode, useLayoutEffect, useRef } from "react";

/** El título de una vista: recibe el foco al aparecer. */
export function ScreenTitle({ children }: { children: ReactNode }) {
  const title = useRef<HTMLHeadingElement>(null);
  // Antes de pintar: si llegara después, le quitaría el foco a lo que ya se pueda pulsar.
  useLayoutEffect(() => title.current?.focus(), []);
  return (
    <h1 ref={title} tabIndex={-1} className="font-medium text-[2rem] leading-10">
      {children}
    </h1>
  );
}
