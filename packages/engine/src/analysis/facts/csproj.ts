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
/** De donde MSBuild también toma la propiedad: solo el más cercano hacia arriba. */
const BUILD_FILE = "directory.build.props";
/** Uno más largo no se lee, como los demás manifiestos. */
const MAX_BUILD_TEXT = 256 * 1024;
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
  const managed = managementOf(elements);
  if (managed !== undefined) claims.centralManagement = [{ value: managed, span: null }];
  for (const element of elements) {
    if (!REFERENCES.has(element.name) || element.parent?.name !== "ItemGroup") continue;
    const id = element.attributes.get("Include")?.toLowerCase() ?? "";
    const known = NUGET.get(id);
    // `VersionOverride` manda sobre lo demás, aunque no se pueda leer.
    const version = written(element, "VersionOverride") ?? written(element, "Version");
    addDependency(claims, known, versionValue(literal(version)), at(element));
    const added = claims.stack?.at(-1);
    if (version === undefined && known && !known.isSatellite && added) {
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

/**
 * Lo que dice un archivo de la gestión central: `false` si la apaga, con condición o sin ella, o si
 * hay que calcularlo; `true` si la pide sin condiciones; `undefined` si no dice nada seguro.
 */
function managementOf(elements: readonly XmlElement[]): boolean | undefined {
  let found: boolean | undefined;
  for (const element of elements) {
    if (element.name !== CENTRAL_PROPERTY || element.parent?.name !== "PropertyGroup") continue;
    const text = element.text?.trim().toLowerCase();
    if (text === "false") return false;
    if (!isConditional(element)) found = text === "true";
  }
  return found;
}

function readCentral({ text }: ManifestSource): Claims | null {
  const elements = readXml(text);
  if (!elements) return null;
  const spans = spansOf(text);
  const written = writtenIn(elements);
  const claims: Claims = { packageVersions: [] };
  const managed = managementOf(elements);
  if (managed !== undefined) claims.centralManagement = [{ value: managed, span: null }];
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

const managedIn = (claims: Claims | undefined): boolean | undefined =>
  claims?.centralManagement?.[0]?.value;

/** El archivo de ese nombre más cercano hacia arriba, leído una sola vez. */
function nearestOf<T>(paths: readonly FilePath[], name: string, read: (path: FilePath) => T) {
  const files = new Map<string, FilePath>();
  for (const path of paths) {
    const own = path.slice(path.lastIndexOf("/") + 1);
    if (own.toLowerCase() === name) files.set(folderOf(path), path);
  }
  const done = new Map<FilePath, T>();
  return (folder: string): T | undefined => {
    for (let at = folder; ; at = folderOf(at)) {
      const path = files.get(at);
      if (path !== undefined) {
        if (!done.has(path)) done.set(path, read(path));
        return done.get(path);
      }
      if (at === "") return undefined;
    }
  };
}

/**
 * Pone la versión a las referencias que no la escriben, con el `Directory.Packages.props` más
 * cercano hacia arriba, si el proyecto pide la gestión central. Manda lo que diga el `.csproj`;
 * después, ese archivo, y por último el `Directory.Build.props` más cercano. `paths`: todos los
 * archivos, también los que no se leen.
 */
export function withCentralVersions(
  looked: readonly Looked[],
  paths: readonly FilePath[],
  sources: ReadonlyMap<FilePath, string>,
): Looked[] {
  const byPath = new Map(looked.map((one) => [one.path, one]));
  const central = nearestOf(paths, CENTRAL_FILE, (path) => {
    const claims = byPath.get(path)?.claims ?? {};
    return { versions: versionsOf(claims), managed: managedIn(claims) };
  });
  const build = nearestOf(paths, BUILD_FILE, (path) => {
    const text = sources.get(path);
    if (text === undefined || text.length > MAX_BUILD_TEXT) return undefined;
    const elements = readXml(text);
    return elements ? managementOf(elements) : undefined;
  });
  return looked.map((one) => {
    const { stack } = one.claims;
    if (!stack?.some(({ value }) => "central" in value)) return one;
    const folder = folderOf(one.path);
    const found = central(folder);
    const isManaged = managedIn(one.claims) ?? found?.managed ?? build(folder) ?? false;
    const claims = stack.map(({ value, span }) => {
      const { central: id, ...dependency } = value as Referenced;
      if (id === undefined) return { value: dependency, span };
      const version = isManaged ? (found?.versions.get(id) ?? null) : null;
      return { value: { ...dependency, version }, span };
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
