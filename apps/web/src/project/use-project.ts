"use client";

import { useSyncExternalStore } from "react";
import { storage } from "../storage/projects";
import { createBrowserSupervisor } from "../worker/browser";
import { createProjectStore, type ProjectState, type RepoState, type SaveState } from "./store";

export const projectStore = createProjectStore(createBrowserSupervisor, storage);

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

export function useSave(): SaveState {
  return useSyncExternalStore(
    projectStore.subscribe,
    projectStore.getSave,
    projectStore.getServerSave,
  );
}
