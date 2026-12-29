// `pyproject.toml`: `[project]`, `[tool.poetry]`, `[tool.pdm]` y los grupos de dependencias.
import { parse } from "smol-toml";
import type { Span } from "../../model/project";
import { addDependency, type KnownDependency, languageClaim, PYPI } from "./known";
import { launchedBy, shellCommands } from "./launchers";
import type { Claims, ManifestReader } from "./reader";
import { parseRequirement, pypiName } from "./requirement";
import { isSpdxExpression } from "./spdx";
import {
  asTable,
  entriesOf,
  field,
  spansOf,
  type Table,
  tableField,
  textValue,
  versionValue,
} from "./text";
import { locateToml, type TomlEntry, tomlPath } from "./toml-positions";

/** Un manifiesto no anida tanto: más hondo es un archivo hostil. */
const MAX_DEPTH = 100;
/** Órdenes que un `composite` puede traer de otros scripts, entre todos. */
const MAX_COMMANDS = 10_000;

interface Where {
  key: (path: string[]) => Span | null;
  /** La cadena `value` dentro de lo asignado en `path`. */
  string: (path: string[], value: string) => Span | null;
}

function positions(text: string): Where {
  const entries = locateToml(text);
  const spans = spansOf(text);
  const entry = (path: string[]): TomlEntry | undefined => {
    const wanted = tomlPath(path);
    return wanted === null ? undefined : entries.get(wanted);
  };
  return {
    key(path) {
      const found = entry(path);
      return found ? spans(found.start, found.end) : null;
    },
    string(path, value) {
      const found = entry(path)?.strings.get(value);
      return found ? spans(...found) : null;
    },
  };
}

/** Qué script lanza cada orden. */
type Launched = ReadonlyMap<string, string>;

/** Con el script que la lanza, si es de pruebas. */
function add(
  claims: Claims,
  name: string,
  known: KnownDependency,
  version: string | null,
  span: Span | null,
  launched: Launched,
): void {
  const script = known.isTest ? (launched.get(name) ?? null) : null;
  addDependency(claims, known, version, span, script);
}

/** `dependencies = ["fastapi>=1"]`: una lista de cadenas. */
function addList(
  claims: Claims,
  list: unknown,
  path: string[],
  at: Where,
  launched: Launched,
): void {
  if (!Array.isArray(list)) return;
  for (const spec of list) {
    if (typeof spec !== "string") continue;
    const parsed = parseRequirement(spec.trim());
    const known = parsed ? PYPI.get(parsed.name) : undefined;
    if (parsed && known) {
      add(claims, parsed.name, known, parsed.version ?? null, at.string(path, spec), launched);
    }
  }
}

/** `[tool.poetry.dependencies]`: el nombre es la clave. */
function addTable(
  claims: Claims,
  table: Table | null,
  path: string[],
  at: Where,
  launched: Launched,
): void {
  for (const [name, value] of entriesOf(table)) {
    const known = PYPI.get(pypiName(name));
    if (!known) continue;
    const version = versionValue(
      typeof value === "string" ? value : field(asTable(value), "version"),
    );
    const span = at.key([...path, name]) ?? at.key([...path, name, "version"]);
    add(claims, pypiName(name), known, version, span, launched);
  }
}

function addDependencies(claims: Claims, data: Table, at: Where, launched: Launched): void {
  const project = tableField(data, "project");
  addList(claims, field(project, "dependencies"), ["project", "dependencies"], at, launched);
  for (const [group, list] of entriesOf(tableField(project, "optional-dependencies"))) {
    addList(claims, list, ["project", "optional-dependencies", group], at, launched);
  }
  for (const [group, list] of entriesOf(tableField(data, "dependency-groups"))) {
    addList(claims, list, ["dependency-groups", group], at, launched);
  }
  const tool = tableField(data, "tool");
  const poetry = tableField(tool, "poetry");
  for (const section of ["dependencies", "dev-dependencies"]) {
    addTable(claims, tableField(poetry, section), ["tool", "poetry", section], at, launched);
  }
  for (const [group, table] of entriesOf(tableField(poetry, "group"))) {
    const path = ["tool", "poetry", "group", group, "dependencies"];
    addTable(claims, tableField(asTable(table), "dependencies"), path, at, launched);
  }
  const groups = tableField(tableField(tool, "pdm"), "dev-dependencies");
  for (const [group, list] of entriesOf(groups)) {
    addList(claims, list, ["tool", "pdm", "dev-dependencies", group], at, launched);
  }
}

const isText = (value: unknown): value is string => typeof value === "string";

/**
 * Las órdenes de un script de PDM. Solo `shell` pasa por una consola: `cmd`, o el texto suelto, es
 * una sola orden. `call` es una función de Python: no se mira.
 */
function ownCommands(script: unknown): string[][] {
  const table = asTable(script);
  const shell = field(table, "shell");
  if (isText(shell)) return shellCommands(shell);
  const cmd = table ? field(table, "cmd") : script;
  if (isText(cmd)) return [cmd.trim().split(/\s+/)];
  return Array.isArray(cmd) && cmd.every(isText) ? [cmd] : [];
}

/**
 * Lo que lanza cada script. `composite` junta órdenes y otros scripts, de los que se sigue un solo
 * nivel. `_` son las opciones de todos.
 */
function pdmScripts(data: Table): [string, string[][]][] {
  const scripts = tableField(tableField(tableField(data, "tool"), "pdm"), "scripts");
  const own = new Map(
    entriesOf(scripts)
      .filter(([name]) => name !== "_")
      .map(([name, script]) => [name, { script, commands: ownCommands(script) }]),
  );
  // Con un tope: miles de `composite` que repiten un script largo serían cuadráticos.
  let left = MAX_COMMANDS;
  return [...own].map(([name, { script, commands }]) => {
    const composite = field(asTable(script), "composite");
    if (!Array.isArray(composite)) return [name, commands];
    const all = composite.filter(isText).flatMap((item) => {
      const words = item.trim().split(/\s+/);
      const other = own.get(words[0] as string);
      const found = other ? other.commands.slice(0, left) : [words];
      left -= found.length;
      return found;
    });
    return [name, all];
  });
}

/** Las que un script lanza sin que ninguna dependencia las nombre. */
function addLaunched(claims: Claims, launched: Launched, at: Where): void {
  const declared = new Set(claims.tests?.map(({ value }) => value.framework));
  for (const [name, known] of PYPI) {
    const script = known.isTest ? launched.get(name) : undefined;
    if (script === undefined || declared.has(known.name)) continue;
    claims.tests ??= [];
    const span = at.key(["tool", "pdm", "scripts", script]);
    claims.tests.push({ value: { framework: known.name, script }, span });
  }
}

function addDescription(claims: Claims, table: Table | null, path: string[], at: Where): void {
  for (const name of ["name", "description"] as const) {
    const value = textValue(field(table, name));
    if (value === null) continue;
    claims[name] ??= [];
    claims[name].push({ value, span: at.key([...path, name]) });
  }
  // `license = "MIT"` o `license = { text = "MIT" }`.
  const written = field(table, "license");
  const license = textValue(
    typeof written === "string" ? written : field(asTable(written), "text"),
  );
  if (license === null || !isSpdxExpression(license)) return;
  claims.license ??= [];
  const span = at.key([...path, "license"]) ?? at.key([...path, "license", "text"]);
  claims.license.push({ value: license, span });
}

function addRequirement(claims: Claims, value: unknown, span: Span | null): void {
  const range = textValue(value);
  if (range === null) return;
  claims.requirements ??= [];
  claims.requirements.push({ value: { name: "python", range }, span });
}

function read(text: string): Claims | null {
  let data: Table;
  try {
    data = parse(text, { maxDepth: MAX_DEPTH }) as Table;
  } catch {
    // Su mensaje cita el archivo: no sale de aquí.
    return null;
  }
  const at = positions(text);
  const claims: Claims = {};
  const project = tableField(data, "project");
  const poetry = tableField(tableField(data, "tool"), "poetry");
  // Un `pyproject.toml` que solo configura herramientas no dice que el proyecto sea de Python.
  if (project || poetry || tableField(data, "build-system")) {
    claims.stack = [languageClaim("Python")];
  }

  addDescription(claims, project, ["project"], at);
  addDescription(claims, poetry, ["tool", "poetry"], at);

  const requires = field(project, "requires-python");
  addRequirement(claims, requires, at.key(["project", "requires-python"]));
  const python = field(tableField(poetry, "dependencies"), "python");
  const path = ["tool", "poetry", "dependencies", "python"];
  addRequirement(claims, python, at.key(path));

  const launched = launchedBy(pdmScripts(data));
  addDependencies(claims, data, at, launched);
  addLaunched(claims, launched, at);
  return claims;
}

export const pyproject: ManifestReader = {
  names: ["pyproject.toml"],
  matches: (name) => name === "pyproject.toml",
  describesProject: true,
  gives: ["name", "description", "license", "stack", "requirements", "tests"],
  read: ({ text }) => read(text),
};
