// R2 de la 2.1: el trozo citado es el que dice el dato, no otro igual de otra parte.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { readStoredProject, type StoredProject } from "../src";
import { analyze, fixtureFiles, fixtureProjects } from "./analyze-helpers";
import { CODE, cited } from "./facts-helpers";

const projectOf = (files: Record<string, string | Uint8Array>) => analyze({ ...CODE, ...files });

/** Cada elemento de una lista con el texto que cita su primer origen. */
function quotes(project: StoredProject, key: "scripts" | "stack" | "environment" | "docker") {
  const fact = project.model.facts[key];
  if (fact.status !== "found") return [];
  return fact.items.flatMap(({ value, sources }) =>
    sources
      .filter(({ span }) => span.endOffset > 0)
      .map((source) => ({ value, text: cited(project, source), line: source.span.startLine })),
  );
}

const key = fc.constantFrom("a", "b", "scripts", "name", 'c"d', "e\\f", "ñ😀", "__proto__", "");
const text = fc.constantFrom("x", '"scripts": {"a": "no"}', "}{][,:", "😀", "\\", "");
const table = fc.array(fc.tuple(key, text), { maxLength: 4 });

/** JSON escrito a mano: admite claves repetidas, que `JSON.stringify` no puede dar. */
const object = (pairs: [string, string][], isEscaped: boolean) =>
  `{${pairs
    .map(([k, v]) => {
      const written = JSON.stringify(k);
      const escaped = isEscaped ? written.replaceAll("a", "\\u0061") : written;
      return `${escaped}: ${JSON.stringify(v)}`;
    })
    .join(",\n")}}`;

describe("R2: el trozo citado", () => {
  it("R2: package.json con claves repetidas, \\u0061, emoji, BOM y CRLF (fast-check)", async () => {
    await fc.assert(
      fc.asyncProperty(
        table,
        table,
        fc.boolean(),
        fc.boolean(),
        fc.boolean(),
        async (first, second, isEscaped, bom, crlf) => {
          const body = `{"description": "😀 \\"scripts\\": {",\n"scripts": ${object(first, false)},\n"other": {"scripts": {"a": "no"}},\n"scripts": ${object(second, isEscaped)}}`;
          const json = `${bom ? "\uFEFF" : ""}${crlf ? body.replaceAll("\n", "\r\n") : body}`;
          const project = await projectOf({ "package.json": json });
          for (const { value, text } of quotes(project, "scripts")) {
            const script = value as { name: string; command: string };
            expect(Object.entries(JSON.parse(`{${text}}`))).toEqual([
              [script.name, script.command],
            ]);
          }
          const fact = project.model.facts.scripts;
          const written = new Map(Object.entries(JSON.parse(body).scripts));
          expect(fact.status === "found" ? fact.items.length : 0).toBe(written.size);
        },
      ),
      { numRuns: 80 },
    );
  });

  it("R2: la misma dependencia en dependencies y devDependencies", async () => {
    const project = await projectOf({
      "package.json": `{\n"dependencies": {"react": "1"},\n"devDependencies": {"react": "2"}\n}`,
    });
    expect(
      quotes(project, "stack").map(({ value, text, line }) => [
        (value as { version: string }).version,
        text,
        line,
      ]),
    ).toEqual([
      ["1", '"react": "1"', 2],
      ["2", '"react": "2"', 3],
    ]);
  });

  it("R2: TOML con cabeceras imitadas, comillas, puntos, [[tablas]] y BOM", async () => {
    const toml = [
      "\uFEFF# [project]",
      '# dependencies = ["flask>=0"]',
      "[tool.x]",
      'doc = """',
      "[project]",
      'dependencies = ["flask>=0"]',
      '"""',
      "[[tool.y]]",
      'dependencies = ["flask>=0"]',
      '[ "project" ]',
      'keywords = ["flask>=2"]',
      "dependencies = [",
      '  # "flask>=2"',
      '  "😀", "flask>=2",',
      "]",
      "[tool.poetry]",
      'dependencies."django" = "^5"',
    ].join("\r\n");
    const project = await projectOf({ "pyproject.toml": toml });
    expect(quotes(project, "stack").map(({ text, line }) => [text, line])).toEqual([
      ['"flask>=2"', 14],
      ['dependencies."django" = "^5"', 17],
    ]);
  });

  it("R2: csproj con comentarios, CDATA y comillas simples", async () => {
    const xml = [
      "\uFEFF<Project>",
      "<!-- <PackageReference Include='xunit' Version='0'/> -->",
      "<ItemGroup><![CDATA[<PackageReference Include='xunit' Version='0'/>]]>",
      "  <Other Note='<PackageReference Include=\"xunit\"/>'/>",
      "  <PackageReference Include='xUnit' Version='2'/> <!-- 😀 -->",
      "</ItemGroup></Project>",
    ].join("\r\n");
    const project = await projectOf({ "A.csproj": xml });
    expect(quotes(project, "stack").map(({ text, line }) => [text, line])).toEqual([
      ["<PackageReference Include='xUnit' Version='2'/>", 5],
    ]);
  });

  it("R2: .env.example y Compose con emoji, BOM y CRLF", async () => {
    const project = await projectOf({
      ".env.example": "\uFEFF# 😀\r\nexport export=1\r\n  # export A=2\r\n",
      // biome-ignore lint/suspicious/noTemplateCurlyInString: es la sintaxis de Compose
      "compose.yaml": '\uFEFF# 😀 ${NO}\r\nservices:\r\n  db:\r\n    a: "😀 ${B:-x} ${C}"\r\n',
    });
    expect(quotes(project, "environment").map(({ text, line }) => [text, line])).toEqual([
      ["export", 2],
      ["A", 3],
      ["${B", 4],
      // biome-ignore lint/suspicious/noTemplateCurlyInString: es la sintaxis de Compose
      ["${C}", 4],
    ]);
    expect(quotes(project, "docker").map(({ text, line }) => [text, line])).toEqual([["db", 3]]);
  });

  it("R2: requirements.txt en UTF-16 sin perder el sitio", async () => {
    const written = "\uFEFF# 😀\r\n-r other.txt\r\nflask==3 ; python_version>'3' # flask==1\r\n";
    const bytes = new Uint8Array(written.length * 2);
    for (let i = 0; i < written.length; i += 1) {
      bytes[i * 2] = written.charCodeAt(i) & 0xff;
      bytes[i * 2 + 1] = written.charCodeAt(i) >> 8;
    }
    const project = await projectOf({ "requirements.txt": bytes });
    expect(quotes(project, "stack").map(({ text, line }) => [text, line])).toEqual([
      ["flask==3 ; python_version>'3'", 3],
    ]);
  });
});

describe("R1 y R8", () => {
  it.each(fixtureProjects())("R1: fixtures/%s pasa por readStoredProject", async (name) => {
    let project: StoredProject;
    try {
      project = await analyze(fixtureFiles(name));
    } catch (error) {
      // Sin código que analizar no hay proyecto que guardar.
      expect(String(error)).toContain("no-supported-files");
      return;
    }
    expect(readStoredProject(structuredClone(project)).ok).toBe(true);
  });

  it("R1: nombres vacíos se guardan y se vuelven a abrir", async () => {
    const project = await projectOf({
      "package.json": '{"engines":{"":">=1"},"scripts":{"":""}}',
      "compose.yaml": 'services:\n  "": {}\n',
    });
    expect(readStoredProject(structuredClone(project)).ok).toBe(true);
  });

  it("R8: barajar las entradas no cambia los hechos (fast-check)", async () => {
    const files = Object.entries(fixtureFiles("facts"));
    const facts = async (entries: [string, string][]) =>
      JSON.stringify((await analyze(Object.fromEntries(entries))).model.facts);
    const expected = await facts(files);
    await fc.assert(
      fc.asyncProperty(
        fc.shuffledSubarray(files, { minLength: files.length, maxLength: files.length }),
        async (shuffled) => {
          expect(await facts(shuffled)).toBe(expected);
        },
      ),
      { numRuns: 10 },
    );
  });
});
