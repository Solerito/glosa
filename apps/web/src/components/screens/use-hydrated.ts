"use client";

import { useSyncExternalStore } from "react";

const never = () => () => {};

/** `false` en el servidor y hasta que React toma la página. */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    never,
    () => true,
    () => false,
  );
}
