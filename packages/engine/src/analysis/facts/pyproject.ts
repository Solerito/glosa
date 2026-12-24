// `pyproject.toml`: `[project]`, `[tool.poetry]` y los grupos de dependencias.
import { parse } from "smol-toml";
import type { Span } from "../../model/project";
import { addDependency, languageClaim, PYPI } from "./known";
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

/** `dependencies = ["fastapi>=1"]`: una lista de cadenas. */
function addList(claims: Claims, list: unknown, path: string[], at: Where): void {
  if (!Array.isArray(list)) return;
  for (const spec of list) {
    if (typeof spec !== "string") continue;
    const parsed = parseRequirement(spec.trim());
    const known = parsed ? PYPI.get(parsed.name) : undefined;
    if (known) addDependency(claims, known, parsed?.version ?? null, at.string(path, spec));
  }
}

/** `[tool.poetry.dependencies]`: el nombre es la clave. */
function addTable(claims: Claims, table: Table | null, path: string[], at: Where): void {
  for (const [name, value] of entriesOf(table)) {
    const known = PYPI.get(pypiName(name));
    if (!known) continue;
    const version = versionValue(
      typeof value === "string" ? value : field(asTable(value), "version"),
    );
    const span = at.key([...path, name]) ?? at.key([...path, name, "version"]);
    addDependency(claims, known, version, span);
  }
}

function addDependencies(claims: Claims, data: Table, at: Where): void {
  const project = tableField(data, "project");
  addList(claims, field(project, "dependencies"), ["project", "dependencies"], at);
  for (const [group, list] of entriesOf(tableField(project, "optional-dependencies"))) {
    addList(claims, list, ["project", "optional-dependencies", group], at);
  }
  for (const [group, list] of entriesOf(tableField(data, "dependency-groups"))) {
    addList(claims, list, ["dependency-groups", group], at);
  }
  const poetry = tableField(tableField(data, "tool"), "poetry");
  for (const section of ["dependencies", "dev-dependencies"]) {
    addTable(claims, tableField(poetry, section), ["tool", "poetry", section], at);
  }
  for (const [group, table] of entriesOf(tableField(poetry, "group"))) {
    const path = ["tool", "poetry", "group", group, "dependencies"];
    addTable(claims, tableField(asTable(table), "dependencies"), path, at);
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

  addDependencies(claims, data, at);
  return claims;
}

export const pyproject: ManifestReader = {
  names: ["pyproject.toml"],
  matches: (name) => name === "pyproject.toml",
  describesProject: true,
  gives: ["name", "description", "license", "stack", "requirements", "tests"],
  read: ({ text }) => read(text),
};
