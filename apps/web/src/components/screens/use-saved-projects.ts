/** Los guardados, y borrarlos: lo comparten la portada y la privacidad. */
import { useCallback, useEffect, useState } from "react";
import { projectStore } from "../../project/use-project";
import {
  deleteAllProjects,
  deleteProject,
  type ListEntry,
  listProjects,
} from "../../storage/projects";

export function useSavedProjects() {
  /** `null`: todavía no se ha mirado. */
  const [entries, setEntries] = useState<ListEntry[] | "unavailable" | null>(null);
  const [outcome, setOutcome] = useState<"removed" | "failed" | null>(null);

  const load = useCallback(
    () =>
      listProjects().then(setEntries, () => {
        setEntries("unavailable");
      }),
    [],
  );
  useEffect(() => {
    void load();
    // Otra pestaña puede haber guardado o borrado.
    window.addEventListener("focus", load);
    // Y en esta puede acabar de guardarse uno con la lista ya a la vista.
    const stop = projectStore.onSaveEnd(load);
    return () => {
      window.removeEventListener("focus", load);
      stop();
    };
  }, [load]);

  /** Uno, o `"all"`. El proyecto abierto deja de decir que está guardado. */
  async function remove(which: string) {
    try {
      if (which === "all") await deleteAllProjects();
      else await deleteProject(which);
      projectStore.forget(which === "all" ? null : which);
      setOutcome("removed");
    } catch {
      setOutcome("failed");
    }
    await load();
  }

  return { entries, outcome, clearOutcome: () => setOutcome(null), remove };
}
