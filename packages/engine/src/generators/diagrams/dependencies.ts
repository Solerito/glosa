// Una caja por módulo y una línea por import resuelto (R11 y R12 de la 2.5).
import type { DiagramGraph } from "../../model/output";
import type { ProjectModel, RelationTarget } from "../../model/project";
import { cyclesIn } from "./cycles";
import { packageOf } from "./externals";
import { assemble, type Box, Lines } from "./graph";
import { KeyMap } from "./key-map";
import { folderOf, modulesInScope } from "./scope";
import type { DiagramRequest } from "./types";

export function dependenciesDiagram(
  model: ProjectModel,
  request: Extract<DiagramRequest, { kind: "dependencies" }>,
): DiagramGraph {
  const { folder, tests, external, groups } = request;
  const prefix = folder ? `${folder}/` : "";
  const boxes: Box[] = [];
  // Un solo índice para las cajas y para los ciclos: con rutas larguísimas, cada búsqueda cuesta.
  const indexes = new KeyMap<number>();
  /** De cada módulo, también los de fuera de la carpeta, su caja o -1. */
  const boxOfModule: number[] = [];
  const languages: string[] = [];
  for (const { id, name, path, language } of modulesInScope(model, null, tests)) {
    indexes.set(id, boxOfModule.length);
    languages.push(language);
    if (!path.startsWith(prefix)) {
      boxOfModule.push(-1);
      continue;
    }
    boxOfModule.push(boxes.length);
    boxes.push({
      id,
      label: name,
      rows: [],
      ref: id,
      type: "module",
      path,
      folder: folderOf(path),
    });
  }

  const boxOfPackage = new KeyMap<number>();
  const packageBox = (target: RelationTarget, language: string): number => {
    if (target.kind !== "external" || !external) return -1;
    const name = packageOf(target.name, target.packageName, language);
    if (name === null) return -1;
    let box = boxOfPackage.get(name);
    if (box === undefined) {
      box = boxes.length;
      boxOfPackage.set(name, box);
      const own = { id: `x:${name}`, label: name, rows: [], ref: null, folder: "" };
      boxes.push({ ...own, type: "package", path: null });
    }
    return box;
  };

  const lines = new Lines();
  /** Los imports seguros entre módulos, para los ciclos. */
  const next: number[][] = boxOfModule.map(() => []);
  /** Los dos módulos de cada línea, por su caja de origen y de destino. */
  const ends: { from: number; to: number; source: number; target: number }[] = [];
  for (const { kind, from, targets, confidence } of model.relations) {
    const source = kind === "imports" ? indexes.get(from) : undefined;
    if (source === undefined) continue;
    const box = boxOfModule[source] ?? -1;
    for (const target of targets) {
      const module = target.kind === "module" ? indexes.get(target.id) : undefined;
      if (module !== undefined && confidence !== "ambiguous") next[source]?.push(module);
      if (box < 0) continue;
      const language = languages[source] ?? "";
      const to = module === undefined ? packageBox(target, language) : (boxOfModule[module] ?? -1);
      if (to < 0) continue;
      lines.add({ from: box, to, kind, confidence, inCycle: false, weight: 1 });
      if (module !== undefined) ends.push({ from: box, to, source, target: module });
    }
  }

  const cycleOf = boxOfModule.map(() => -1);
  for (const [i, cycle] of cyclesIn(next).entries()) {
    for (const module of cycle) cycleOf[module] = i;
  }
  const inCycle = new Set<string>();
  for (const { from, to, source, target } of ends) {
    const cycle = cycleOf[source] ?? -1;
    if (cycle >= 0 && cycle === cycleOf[target]) inCycle.add(`${from} ${to}`);
  }
  const all = lines.all;
  for (const line of all) {
    // Lo que no es seguro no se presenta como parte de un ciclo.
    line.inCycle = line.confidence !== "ambiguous" && inCycle.has(`${line.from} ${line.to}`);
  }
  return assemble("dependencies", boxes, all, { groups, root: folder ?? "", closes: true });
}
