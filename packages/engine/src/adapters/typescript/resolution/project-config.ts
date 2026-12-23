// Lo leído de la configuración de un proyecto, una sola vez por índice: miles de archivos preguntan
// por los mismos `tsconfig.json`.
import type { FilePath } from "../../../model/project";
import type { ProjectIndex } from "../../types";
import { type JsonObject, parseConfig, textField } from "./config-json";
import { folderOf, upwards } from "./project-files";

/**
 * Lo que se puede gastar en alias y paquetes en todo el proyecto. Cada paso son menos de 100 ns: con
 * una configuración hostil se corta en unos segundos. Un proyecto de 5.000 archivos con 20 imports
 * de paquete en cada uno y rutas normales no llega a la mitad.
 */
const MAX_STEPS = 100_000_000;
/** Buscar un archivo con todas sus extensiones, y lo que suma cada carácter de su ruta. */
const FILE_COST = 100;
const CHARACTER_COST = 2;
/** Lo que cuesta mirar la configuración de una carpeta. */
export const FOLDER_COST = 20;

export interface OwnPackage {
  folder: string;
  manifest: JsonObject;
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const baseName = (path: FilePath) => path.slice(path.lastIndexOf("/") + 1);

/** `tsconfig.json` primero, luego `jsconfig.json` y las demás por orden alfabético. */
const rank = (path: FilePath) => ["tsconfig.json", "jsconfig.json"].indexOf(baseName(path)) >>> 0;

export class ProjectConfig {
  readonly index: ProjectIndex;
  /** Los `tsconfig*.json` y `jsconfig*.json` de cada carpeta, en el orden en que mandan. */
  readonly tsconfigs = new Map<string, FilePath[]>();
  /** Los `package.json` por carpeta. */
  readonly manifests = new Map<string, JsonObject>();
  /** Los paquetes del proyecto, por nombre. */
  readonly packages = new Map<string, OwnPackage[]>();
  private readonly parsed = new Map<FilePath, JsonObject | null>();
  private readonly nearest = new Map<object, Nearest>();
  private steps = MAX_STEPS;

  constructor(index: ProjectIndex) {
    this.index = index;
    const paths = [...index.configPaths()].sort((a, b) => rank(a) - rank(b) || compare(a, b));
    for (const path of paths) {
      const name = baseName(path);
      const folder = folderOf(path);
      if (/^[jt]sconfig.*\.json$/.test(name)) {
        const siblings = this.tsconfigs.get(folder);
        if (siblings) siblings.push(path);
        else this.tsconfigs.set(folder, [path]);
      } else if (name === "package.json") {
        const manifest = this.read(path);
        if (!manifest) continue;
        this.manifests.set(folder, manifest);
        const ownName = textField(manifest, "name");
        if (!ownName) continue;
        const same = this.packages.get(ownName);
        if (same) same.push({ folder, manifest });
        else this.packages.set(ownName, [{ folder, manifest }]);
      }
    }
  }

  read(path: FilePath): JsonObject | null {
    let found = this.parsed.get(path);
    if (found === undefined) {
      const text = this.index.readConfig(path);
      // Lo que no está no se guarda: se pregunta por rutas que salen del código.
      if (text === null) return null;
      found = parseConfig(text);
      this.parsed.set(path, found);
    }
    return found;
  }

  /** `false` si ya se ha gastado todo: a partir de ahí no se miran alias ni paquetes. */
  spend(count: number): boolean {
    this.steps -= count;
    return this.steps > 0;
  }

  /** Lo que cuesta buscar un archivo cuya ruta mide `length`. */
  spendSearch(length: number): boolean {
    return this.spend(FILE_COST + CHARACTER_COST * length);
  }

  get exhausted(): boolean {
    return this.steps <= 0;
  }

  /** Lo que tienen en `map` una carpeta y las que la contienen, de dentro afuera. */
  *around<T>(map: ReadonlyMap<string, T>, folder: string): Generator<[string, T]> {
    let known = this.nearest.get(map);
    if (!known) {
      known = { from: new Map(), above: new Map() };
      this.nearest.set(map, known);
    }
    let at = known.from.get(folder);
    if (at === undefined) {
      at = this.closest(map, folder);
      known.from.set(folder, at);
    }
    while (at !== null) {
      const value = map.get(at);
      if (value === undefined || !this.spend(FOLDER_COST)) return;
      yield [at, value];
      let next = known.above.get(at);
      if (next === undefined) {
        next = at === "" ? null : this.closest(map, folderOf(at));
        known.above.set(at, next);
      }
      at = next;
    }
  }

  private closest(map: ReadonlyMap<string, unknown>, folder: string): string | null {
    for (const current of upwards(folder)) {
      this.spend(FOLDER_COST);
      if (map.has(current)) return current;
    }
    return null;
  }
}

/**
 * La carpeta más cercana que tiene algo: subir una a una en cada import sería lento en un archivo muy
 * profundo.
 */
interface Nearest {
  /** Desde la de cada archivo, contándola a ella. */
  from: Map<string, string | null>;
  /** Por encima de cada una que tiene algo. */
  above: Map<string, string | null>;
}

const configs = new WeakMap<ProjectIndex, ProjectConfig>();

export function configOf(index: ProjectIndex): ProjectConfig {
  let found = configs.get(index);
  if (!found) {
    found = new ProjectConfig(index);
    configs.set(index, found);
  }
  return found;
}
