// `.csproj` y `Directory.Packages.props`. No se evalúa nada de MSBuild: un valor con `$(…)` no se usa.
import type { FilePath, Span } from "../../model/project";
import { addDependency, languageClaim, NUGET } from "./known";
import type { Looked } from "./manifests";
import { folderOf } from "./merge";
import type { Claims, ManifestReader, ManifestSource, ValueOf } from "./reader";
import { isSpdxExpression } from "./spdx";
import { spansOf, textValue, versionValue } from "./text";
import { readXml, type XmlElement } from "./xml";

const EXTENSION = ".csproj";
const CENTRAL_FILE = "directory.packages.props";
const CENTRAL_PROPERTY = "ManagePackageVersionsCentrally";
const REFERENCES = new Set(["PackageReference", "FrameworkReference"]);

/** El texto escrito tal cual; `null` si hay que calcularlo. */
const literal = (value: string | null | undefined): string | null => {
  const text = textValue(value);
  return text === null || /[$@%]\(/.test(text) ? null : text;
};

function read({ path, text }: ManifestSource): Claims | null {
  const elements = readXml(text);
  if (!elements) return null;
  if (elements[0]?.name !== "Project") return {};
  const spans = spansOf(text);
  const at = ({ start, end }: XmlElement): Span => spans(start, end);
  const claims: Claims = {
    stack: [languageClaim("C#")],
    install: [{ value: "dotnet restore", span: null }],
    requirements: [],
  };

  const properties = (name: string) =>
    elements.flatMap((element) => {
      const value = element.name === name ? literal(element.text) : null;
      return value === null || element.parent?.name !== "PropertyGroup" ? [] : [{ element, value }];
    });
  const claimed = (name: string) =>
    properties(name).map(({ element, value }) => ({ value, span: at(element) }));

  const names = claimed("AssemblyName");
  const file = path.slice(path.lastIndexOf("/") + 1, -EXTENSION.length);
  claims.name = names.length > 0 ? names : [{ value: file, span: null }];
  claims.description = claimed("Description");
  claims.license = claimed("PackageLicenseExpression").filter(({ value }) =>
    isSpdxExpression(value),
  );
  for (const property of ["TargetFramework", "TargetFrameworks"]) {
    for (const { element, value } of properties(property)) {
      for (const range of value.split(";")) {
        const target = literal(range);
        if (target === null) continue;
        claims.requirements?.push({ value: { name: "dotnet", range: target }, span: at(element) });
      }
    }
  }

  const written = writtenIn(elements);
  const isCentral = !isCentralOff(elements);
  for (const element of elements) {
    if (!REFERENCES.has(element.name) || element.parent?.name !== "ItemGroup") continue;
    const id = element.attributes.get("Include")?.toLowerCase() ?? "";
    const known = NUGET.get(id);
    // `VersionOverride` manda sobre lo demás, aunque no se pueda leer.
    const version = written(element, "VersionOverride") ?? written(element, "Version");
    addDependency(claims, known, versionValue(literal(version)), at(element));
    const added = claims.stack?.at(-1);
    if (version === undefined && known && !known.isSatellite && added && isCentral) {
      // La versión está en otro archivo: se busca al juntarlos.
      added.value = { ...added.value, central: id } as ValueOf<"stack">;
    }
  }
  return claims;
}

/** Lo escrito como atributo o, si no, como hijo. `null`: está, pero no se puede leer. */
function writtenIn(elements: readonly XmlElement[]) {
  const children = new Map<XmlElement, Map<string, string | null>>();
  for (const { name, parent, text } of elements) {
    if ((name !== "Version" && name !== "VersionOverride") || !parent) continue;
    let found = children.get(parent);
    if (!found) {
      found = new Map();
      children.set(parent, found);
    }
    found.set(name, text);
  }
  return (element: XmlElement, name: string): string | null | undefined =>
    element.attributes.has(name) ? element.attributes.get(name) : children.get(element)?.get(name);
}

const isCentralOff = (elements: readonly XmlElement[]): boolean =>
  elements.some(
    ({ name, text }) => name === CENTRAL_PROPERTY && text?.trim().toLowerCase() === "false",
  );

function readCentral({ text }: ManifestSource): Claims | null {
  const elements = readXml(text);
  if (!elements) return null;
  const spans = spansOf(text);
  const written = writtenIn(elements);
  const claims: Claims = { packageVersions: [] };
  if (isCentralOff(elements)) return claims;
  for (const element of elements) {
    if (element.name !== "PackageVersion" || element.parent?.name !== "ItemGroup") continue;
    const removed = element.attributes.get("Remove");
    const id = removed ?? element.attributes.get("Include") ?? element.attributes.get("Update");
    if (!id) continue;
    const version = removed ? null : versionValue(literal(written(element, "Version")));
    claims.packageVersions?.push({
      value: {
        id: id.toLowerCase(),
        version,
        ...(isConditional(element) && { conditional: true }),
      },
      span: spans(element.start, element.end),
    });
  }
  return claims;
}

/** ¿Puede no aplicarse? Por un `Condition` suyo o de algo que lo envuelve, o por ir en un `Choose`. */
function isConditional(element: XmlElement): boolean {
  for (let at: XmlElement | null = element; at; at = at.parent) {
    if (at.attributes.has("Condition") || at.name === "When" || at.name === "Otherwise")
      return true;
  }
  return false;
}

/**
 * De cada paquete, su versión; `null` si el archivo dice más de una cosa o si solo la dice con
 * condiciones, que puede que no se cumplan.
 */
function versionsOf(claims: Claims): Map<string, string | null> {
  const found = new Map<string, string | null>();
  const sure = new Set<string>();
  for (const { value } of claims.packageVersions ?? []) {
    const isSame = !found.has(value.id) || found.get(value.id) === value.version;
    found.set(value.id, isSame ? value.version : null);
    if (!value.conditional) sure.add(value.id);
  }
  for (const id of found.keys()) if (!sure.has(id)) found.set(id, null);
  return found;
}

type Referenced = ValueOf<"stack"> & { central?: string };

/**
 * Pone la versión a las referencias que no la escriben, con el `Directory.Packages.props` más
 * cercano hacia arriba, lo diga o no. `paths`: todos los archivos, también los que no se leen.
 */
export function withCentralVersions(
  looked: readonly Looked[],
  paths: readonly FilePath[],
): Looked[] {
  const files = new Map<string, FilePath>();
  for (const path of paths) {
    const name = path.slice(path.lastIndexOf("/") + 1);
    if (name.toLowerCase() === CENTRAL_FILE) files.set(folderOf(path), path);
  }
  const byPath = new Map(looked.map((one) => [one.path, one]));
  const read = new Map<FilePath, Map<string, string | null>>();
  const nearest = (folder: string): Map<string, string | null> | undefined => {
    for (let at = folder; ; at = folderOf(at)) {
      const path = files.get(at);
      if (path !== undefined) {
        let found = read.get(path);
        if (!found) {
          found = versionsOf(byPath.get(path)?.claims ?? {});
          read.set(path, found);
        }
        return found;
      }
      if (at === "") return undefined;
    }
  };
  return looked.map((one) => {
    const { stack } = one.claims;
    if (!stack?.some(({ value }) => "central" in value)) return one;
    const versions = nearest(folderOf(one.path));
    const claims = stack.map(({ value, span }) => {
      const { central, ...dependency } = value as Referenced;
      if (central === undefined) return { value: dependency, span };
      return { value: { ...dependency, version: versions?.get(central) ?? null }, span };
    });
    return { ...one, claims: { ...one.claims, stack: claims } };
  });
}

export const centralPackages: ManifestReader = {
  names: ["Directory.Packages.props"],
  matches: (name) => name === CENTRAL_FILE,
  gives: [],
  read: readCentral,
};

export const csproj: ManifestReader = {
  names: [`*${EXTENSION}`],
  matches: (name) => name.endsWith(EXTENSION) && name.length > EXTENSION.length,
  describesProject: true,
  gives: ["name", "description", "license", "stack", "requirements", "install", "tests"],
  read,
};
