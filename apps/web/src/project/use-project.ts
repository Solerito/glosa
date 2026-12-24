"use client";

import { useSyncExternalStore } from "react";
import { createBrowserSupervisor } from "../worker/browser";
import { createProjectStore, type ProjectState } from "./store";

export const projectStore = createProjectStore(createBrowserSupervisor);

export function useProject(): ProjectState {
  return useSyncExternalStore(
    projectStore.subscribe,
    projectStore.getState,
    projectStore.getServerState,
  );
}
