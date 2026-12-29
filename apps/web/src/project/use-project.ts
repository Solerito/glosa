"use client";

import { useSyncExternalStore } from "react";
import { onRemovedElsewhere, storage } from "../storage/projects";
import { createBrowserSupervisor } from "../worker/browser";
import { saveFile } from "./download";
import {
  createProjectStore,
  type ExportState,
  type ProjectState,
  type RepoState,
  type SaveState,
} from "./store";

export const projectStore = createProjectStore(createBrowserSupervisor, storage, saveFile);
onRemovedElsewhere((ids) => projectStore.removedElsewhere(ids));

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

export function useExport(): ExportState {
  return useSyncExternalStore(
    projectStore.subscribe,
    projectStore.getExport,
    projectStore.getServerExport,
  );
}
