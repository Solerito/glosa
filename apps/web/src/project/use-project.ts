"use client";

import { useSyncExternalStore } from "react";
import { createBrowserSupervisor } from "../worker/browser";
import { createProjectStore, type ProjectState, type RepoState } from "./store";

export const projectStore = createProjectStore(createBrowserSupervisor);

export function useProject(): ProjectState {
  return useSyncExternalStore(
    projectStore.subscribe,
    projectStore.getState,
    projectStore.getServerState,
  );
}

export function useRepo(): RepoState {
  return useSyncExternalStore(
    projectStore.subscribe,
    projectStore.getRepo,
    projectStore.getServerRepo,
  );
}
