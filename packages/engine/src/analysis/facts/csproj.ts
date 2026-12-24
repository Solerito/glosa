// `.csproj`. No se evalúa nada de MSBuild: un valor con `$(…)` no se usa.
import type { Span } from "../../model/project";
import { addDependency, languageClaim, NUGET } from "./known";
import type { Claims, ManifestReader, ManifestSource } from "./reader";
import { isSpdxExpression } from "./spdx";
import { spansOf, textValue, versionValue } from "./text";
import { readXml, type XmlElement } from "./xml";

const EXTENSION = ".csproj";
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

  /** `<Version>` puede ir como hijo en vez de como atributo. */
  const childVersions = new Map<XmlElement, string | null>();
  for (const element of elements) {
    if (element.name === "Version" && element.parent) {
      childVersions.set(element.parent, element.text);
    }
  }
  for (const element of elements) {
    if (!REFERENCES.has(element.name) || element.parent?.name !== "ItemGroup") continue;
    const known = NUGET.get(element.attributes.get("Include")?.toLowerCase() ?? "");
    const version = element.attributes.get("Version") ?? childVersions.get(element);
    addDependency(claims, known, versionValue(literal(version)), at(element));
  }
  return claims;
}

export const csproj: ManifestReader = {
  names: [`*${EXTENSION}`],
  matches: (name) => name.endsWith(EXTENSION) && name.length > EXTENSION.length,
  describesProject: true,
  gives: ["name", "description", "license", "stack", "requirements", "install", "tests"],
  read,
};
