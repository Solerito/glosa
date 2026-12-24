// `package.json`.
import { type JsonEntry, locateKeys } from "./json-positions";
import { addDependency, managerClaims, NPM } from "./known";
import { launchers } from "./launchers";
import type { Claims, ManifestReader } from "./reader";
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
  withoutBom,
} from "./text";

const DEPENDENCY_FIELDS = [
  "dependencies",
  "devDependencies",
  "peerDependencies",
  "optionalDependencies",
];
/** El nombre y la versión sin el resumen: `pnpm@9.1.0+sha512.…`. */
const PACKAGE_MANAGER = /^([a-z]+)(?:@([^+\s]+))?(?:\+|$)/;

function read(text: string): Claims | null {
  const body = withoutBom(text);
  if (body.trim() === "") return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return null;
  }
  const data = asTable(parsed);
  if (!data) return {};

  const keys = locateKeys(text, text.length - body.length);
  const spans = spansOf(text);
  const at = (entry: JsonEntry | undefined) => (entry ? spans(entry.start, entry.end) : null);
  const inside = (name: string, key: string) => at(keys.get(name)?.keys.get(key));
  const claims: Claims = {};

  for (const name of ["name", "description"] as const) {
    const value = textValue(field(data, name));
    if (value !== null) claims[name] = [{ value, span: at(keys.get(name)) }];
  }
  const license = textValue(field(data, "license"));
  if (license !== null && isSpdxExpression(license)) {
    claims.license = [{ value: license, span: at(keys.get("license")) }];
  }

  claims.requirements = entriesOf(tableField(data, "engines")).flatMap(([name, value]) => {
    const range = textValue(value);
    return range === null ? [] : [{ value: { name, range }, span: inside("engines", name) }];
  });

  const manager = PACKAGE_MANAGER.exec(textValue(field(data, "packageManager")) ?? "");
  if (manager) {
    const span = at(keys.get("packageManager"));
    Object.assign(claims, managerClaims(manager[1] ?? "", manager[2] ?? null, span));
  }

  const scripts = entriesOf(tableField(data, "scripts")).filter(
    (entry): entry is [string, string] => typeof entry[1] === "string",
  );
  claims.scripts = scripts.map(([name, command]) => ({
    value: { name, command },
    span: inside("scripts", name),
  }));

  addDependencies(claims, data, launchers(scripts), inside);
  return claims;
}

function addDependencies(
  claims: Claims,
  data: Table,
  found: Map<string, string>,
  inside: (name: string, key: string) => ReturnType<ReturnType<typeof spansOf>> | null,
): void {
  for (const section of DEPENDENCY_FIELDS) {
    for (const [name, value] of entriesOf(tableField(data, section))) {
      const known = NPM.get(name);
      if (!known || typeof value !== "string") continue;
      const span = inside(section, name);
      const script = known.command === undefined ? null : (found.get(known.command) ?? null);
      addDependency(claims, known, versionValue(value), span, script);
    }
  }
}

export const packageJson: ManifestReader = {
  names: ["package.json"],
  matches: (name) => name === "package.json",
  describesProject: true,
  gives: [
    "name",
    "description",
    "license",
    "stack",
    "requirements",
    "packageManager",
    "install",
    "scripts",
    "tests",
  ],
  read: ({ text }) => read(text),
};
