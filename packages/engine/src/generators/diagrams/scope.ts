// Qué módulos entran en un grafo (R4 y R5 de la 2.5).
import type { FilePath, ModuleNode, ProjectModel } from "../../model/project";
import { KeyMap } from "./key-map";

export const folderOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf("/")));

/** Dice si una ruta entra: las de prueba, solo si se piden, y lo de fuera de `folder`, nunca. */
export function pathFilter(
  model: ProjectModel,
  folder: FilePath | null,
  tests: boolean,
): (path: FilePath) => boolean {
  const testFiles = new KeyMap<true>();
  let hasTests = false;
  if (!tests) {
    for (const { path, isTest } of model.files) {
      if (!isTest) continue;
      testFiles.set(path, true);
      hasTests = true;
    }
  }
  const prefix = folder ? `${folder}/` : "";
  // Sin archivos de prueba no se busca: con rutas larguísimas, cada búsqueda cuesta.
  return (path) => path.startsWith(prefix) && !(hasTests && testFiles.get(path));
}

export function modulesInScope(
  model: ProjectModel,
  folder: FilePath | null,
  tests: boolean,
): ModuleNode[] {
  const isInside = pathFilter(model, folder, tests);
  return model.modules.filter(({ path }) => isInside(path));
}
