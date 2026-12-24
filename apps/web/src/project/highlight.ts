/** Los tonos de cada archivo: se piden al verlo y se guardan mientras dure el proyecto. */
import type { StoredProject } from "@glosa/engine";
import { useEffect, useState } from "react";
import type { Token } from "./code";
import { projectStore } from "./use-project";

const NONE: readonly Token[] = [];
const cache = new WeakMap<StoredProject, Map<string, readonly Token[]>>();
const asking = new WeakMap<StoredProject, Map<string, Promise<readonly Token[]>>>();
/** Cuántos bloques a la vista esperan cada archivo: lo que ya no mira nadie no se pide. */
const watching = new WeakMap<StoredProject, Map<string, number>>();

function mapOf<Value>(all: WeakMap<StoredProject, Map<string, Value>>, project: StoredProject) {
  let map = all.get(project);
  if (!map) {
    map = new Map();
    all.set(project, map);
  }
  return map;
}

function ask(project: StoredProject, path: string, source: string): Promise<readonly Token[]> {
  const pending = mapOf(asking, project);
  let answer = pending.get(path);
  if (!answer) {
    const language = project.model.files.find((file) => file.path === path)?.language;
    const wanted = () => (mapOf(watching, project).get(path) ?? 0) > 0;
    answer = language
      ? projectStore.highlight({ path, language, source }, wanted).then((outcome) => {
          // Solo se guarda lo que ha salido bien: lo demás se vuelve a pedir al volver a verlo.
          if (outcome.status !== "done") return NONE;
          mapOf(cache, project).set(path, outcome.tokens);
          return outcome.tokens;
        })
      : Promise.resolve(NONE);
    pending.set(path, answer);
    void answer.finally(() => pending.delete(path));
  }
  return answer;
}

export function useTokens(
  project: StoredProject,
  path: string,
  source: string,
  visible: boolean,
): readonly Token[] {
  const [, setArrived] = useState(0);
  const known = cache.get(project)?.get(path);
  useEffect(() => {
    if (!visible || known) return;
    let alive = true;
    const watchers = mapOf(watching, project);
    watchers.set(path, (watchers.get(path) ?? 0) + 1);
    void ask(project, path, source).then((tokens) => {
      if (alive && tokens !== NONE) setArrived((count) => count + 1);
    });
    return () => {
      alive = false;
      watchers.set(path, (watchers.get(path) ?? 1) - 1);
    };
  }, [project, path, source, visible, known]);
  return known ?? NONE;
}
