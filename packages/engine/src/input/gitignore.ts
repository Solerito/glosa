// Qué dicen los `.gitignore` de una ruta, como lo diría Git: anidados, con negación, gana la
// última regla del archivo más profundo y no se rescata nada de una carpeta ignorada.
import { latin1, utf8Bytes } from "./encoding";
import { compileGlob, type Glob, matchGlob, type Work } from "./gitignore-pattern";
import { MAX_IGNORE_BYTES, MAX_IGNORE_RULES, MAX_IGNORE_STEPS } from "./limits";

/** Lee un `.gitignore`; `bytes` es `null` si no se puede. `cost`: lo que ha costado leerlo. */
export type IgnoreLoad = () => Promise<{ bytes: Uint8Array | null; cost: number }>;

export interface IgnoreWalker {
  /** La ruta de un archivo. Conviene preguntar en orden: cada carpeta se mira una vez. */
  isIgnored(path: string): Promise<boolean>;
  /** Se acabó el tope: desde entonces no se aplica ninguna regla. */
  readonly exhausted: boolean;
  readonly steps: number;
}

interface Rule {
  negated: boolean;
  dirOnly: boolean;
  /** Sin barra: se compara solo el nombre, a cualquier altura. */
  nameOnly: boolean;
  glob: Glob;
}
interface RuleSet {
  /** Cuántas carpetas tiene delante. */
  depth: number;
  /** Bytes de su carpeta, con la barra: lo que se quita para comparar. */
  base: number;
  rules: Rule[];
}

/** Lo que cuesta abrir un archivo aunque esté vacío. */
const COST_PER_FILE = 512;
/** Pasos que vale entrar en una carpeta, más uno por cada 16 caracteres de su ruta. */
const STEPS_PER_FOLDER = 32;

/** `files`: un lector por carpeta que tenga `.gitignore`; `""` es la raíz. */
export function createIgnoreWalker(files: ReadonlyMap<string, IgnoreLoad>): IgnoreWalker {
  const work: Work = { steps: 0 };
  const folders: { name: string; ignored: boolean }[] = [];
  const sets: RuleSet[] = [];
  let bytesRead = 0;
  let ruleCount = 0;
  let exhausted = false;
  let rootLoaded = false;
  // Cortar una ruta y buscarla cuesta su largo: solo se hace si algún `.gitignore` mide eso.
  const lengths = new Set(Array.from(files.keys(), (folder) => folder.length));

  const load = async (folder: string, depth: number, base: number) => {
    const source = files.get(folder);
    if (!source) return;
    if (bytesRead > MAX_IGNORE_BYTES) {
      exhausted = true;
      return;
    }
    const { bytes, cost } = await source();
    bytesRead += cost + COST_PER_FILE;
    if (!bytes) return;
    const rules = parseRules(bytes, MAX_IGNORE_RULES - ruleCount);
    ruleCount += rules.length;
    if (ruleCount > MAX_IGNORE_RULES) exhausted = true;
    // Sin reglas no se apila: recorrerlo no costaría pasos.
    else if (rules.length > 0) sets.push({ depth, base, rules });
  };

  const matches = (path: string, name: string, isFolder: boolean): boolean => {
    for (let s = sets.length - 1; s >= 0; s -= 1) {
      const { base, rules } = sets[s] as RuleSet;
      const relative = path.slice(base);
      for (let r = rules.length - 1; r >= 0; r -= 1) {
        const rule = rules[r] as Rule;
        const subject = rule.nameOnly ? name : relative;
        work.steps += 1;
        const applies = !rule.dirOnly || isFolder;
        const matched = applies && matchGlob(rule.glob, subject, work, MAX_IGNORE_STEPS);
        if (work.steps > MAX_IGNORE_STEPS) {
          exhausted = true;
          return false;
        }
        if (matched) return !rule.negated;
      }
    }
    return false;
  };

  const isIgnored = async (path: string): Promise<boolean> => {
    if (!rootLoaded) {
      rootLoaded = true;
      await load("", 0, 0);
    }
    const names = path.split("/");
    const encoded = utf8Bytes(path);
    const byteNames = encoded === path ? names : encoded.split("/");
    const depth = names.length - 1;

    let shared = 0;
    let end = -1;
    let byteEnd = -1;
    while (shared < depth && folders[shared]?.name === names[shared]) {
      end += (names[shared]?.length ?? 0) + 1;
      byteEnd += (byteNames[shared]?.length ?? 0) + 1;
      shared += 1;
    }
    folders.length = shared;
    while ((sets.at(-1)?.depth ?? 0) > shared) sets.pop();

    for (let i = shared; i < depth && !exhausted; i += 1) {
      const name = names[i] ?? "";
      end += name.length + 1;
      byteEnd += (byteNames[i]?.length ?? 0) + 1;
      // Las rutas muy hondas también gastan: cortar y buscar la carpeta cuesta su largo.
      work.steps += STEPS_PER_FOLDER + (end >> 4);
      if (work.steps > MAX_IGNORE_STEPS) exhausted = true;
      const ignored =
        folders[i - 1]?.ignored === true ||
        matches(encoded.slice(0, byteEnd), byteNames[i] ?? "", true);
      folders.push({ name, ignored });
      // Git no lee el `.gitignore` de una carpeta ignorada.
      if (!ignored && !exhausted && lengths.has(end)) {
        await load(path.slice(0, end), i + 1, byteEnd + 1);
      }
    }
    if (exhausted) return false;
    if (folders.at(-1)?.ignored === true) return true;
    return matches(encoded, byteNames.at(-1) ?? "", false);
  };

  return {
    isIgnored: async (path) => (exhausted ? false : isIgnored(path)),
    get exhausted() {
      return exhausted;
    },
    get steps() {
      return work.steps;
    },
  };
}

/** Para en cuanto pasa de `room`: devuelve una de más, para que se note. */
function parseRules(bytes: Uint8Array, room: number): Rule[] {
  let text = latin1(bytes);
  // El BOM de UTF-8.
  if (text.startsWith("\xef\xbb\xbf")) text = text.slice(3);

  const rules: Rule[] = [];
  for (const raw of text.split("\n")) {
    const nul = raw.indexOf("\0");
    let line = nul < 0 ? raw : raw.slice(0, nul);
    if (line.startsWith("#")) continue;
    if (line.endsWith("\r")) line = line.slice(0, -1);
    line = trimSpaces(line);

    const negated = line.startsWith("!");
    if (negated) line = line.slice(1);
    const dirOnly = line.endsWith("/");
    if (dirOnly) line = line.slice(0, -1);
    if (line === "") continue;

    const nameOnly = !line.includes("/");
    // La barra inicial solo dice que la regla es relativa a su carpeta.
    if (line.startsWith("/")) line = line.slice(1);
    const glob = compileGlob(line);
    if (glob) rules.push({ negated, dirOnly, nameOnly, glob });
    if (rules.length > room) break;
  }
  return rules;
}

/** Quita los espacios finales, salvo los escapados. */
function trimSpaces(line: string): string {
  let space = -1;
  for (let i = 0; i < line.length; i += 1) {
    const char = line.charAt(i);
    if (char === " ") {
      if (space < 0) space = i;
      continue;
    }
    if (char === "\\") {
      i += 1;
      if (i >= line.length) return line;
    }
    space = -1;
  }
  return space < 0 ? line : line.slice(0, space);
}
