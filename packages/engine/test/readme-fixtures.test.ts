// El README de los proyectos de `fixtures/`: el esperado de `facts` y `sample`, revisado a mano, y
// que ningún dato salga sin su origen (R4).
import { describe, expect, it } from "vitest";
import {
  buildReadme,
  mergeReadme,
  type ProjectModel,
  type ReadmeTemplate,
  renderMerge,
  renderReadme,
} from "../src";
import { analyze, fixtureFiles, fixtureProjects } from "./analyze-helpers";

/** `cs-basic` y `py-basic` no tienen código que hoy se analice. */
const ANALYZABLE = fixtureProjects().filter((name) => !["cs-basic", "py-basic"].includes(name));

const TEMPLATES: ReadmeTemplate[] = ["essential", "complete", "portfolio"];

/** Los requisitos cuyo nombre se escribe de otra forma. */
const RENAMED = new Set(["node", "python", "dotnet"]);

const modelOf = async (project: string) => (await analyze(fixtureFiles(project))).model;

/** Todo texto que dan los hechos y los endpoints. */
function factValues({ facts, endpoints }: ProjectModel): string[] {
  const { name, description, license, existingReadme: _, ...lists } = facts;
  const found: unknown[] = [];
  for (const fact of [name, description, license]) {
    if (fact.status === "found") found.push(fact.value);
    if (fact.status === "conflict") found.push(...fact.options.map(({ value }) => value));
  }
  for (const list of Object.values(lists)) {
    if (list.status !== "found") continue;
    for (const { value } of list.items) {
      if (typeof value === "string") found.push(value);
      // `kind` y `hasExample` no se enseñan: se traducen.
      else found.push(...Object.entries(value).flatMap(([k, v]) => (k === "kind" ? [] : [v])));
    }
  }
  for (const { path, at } of endpoints) found.push(path, at.path);
  return found.filter((value): value is string => typeof value === "string" && value !== "");
}

/**
 * Que `value` salga como dato y no como parte de una frase de Glosa: en código, en una celda o,
 * como el nombre, la descripción y las tecnologías, escrito como texto.
 */
const isShown = (markdown: string, value: string) =>
  markdown.includes(`\`${value}\``) ||
  markdown.includes(`| ${value} |`) ||
  markdown.includes(` run ${value}\``) ||
  markdown
    .split("\n")
    .some(
      (line) =>
        line === value ||
        line === `# ${value}` ||
        line === `- ${value}` ||
        line.startsWith(`- ${value} \``),
    );

it("R4: el nombre, la descripción y las tecnologías se reconocen escritos como texto", async () => {
  const model = await modelOf("facts");
  const { name, description, stack } = model.facts;
  if (name.status !== "found" || description.status !== "found" || stack.status !== "found") {
    throw new Error("facts ya no tiene nombre, descripción y tecnologías");
  }
  const markdown = renderReadme(buildReadme(model, "complete").sections);
  const written = [name.value, description.value, ...stack.items.map(({ value }) => value.name)];
  for (const value of written) expect(isShown(markdown, value), value).toBe(true);
});

it.each(["facts", "sample"])(
  "R25: generar el README de %s va sobrado de tiempo",
  async (project) => {
    const model = await modelOf(project);
    // El tope es de 50 ms; con margen para una máquina de CI, y sin contar el primer calentamiento.
    buildReadme(model, "complete");
    const started = performance.now();
    renderReadme(buildReadme(model, "complete").sections);
    expect(performance.now() - started).toBeLessThan(250);
  },
);

describe.each(ANALYZABLE)("%s", (project) => {
  it("R4: todo dato del proyecto que sale está en `data`, con un origen que existe", async () => {
    const model = await modelOf(project);
    const files = new Set(model.files.map(({ path }) => path));
    const values = factValues(model);
    for (const template of TEMPLATES) {
      for (const section of buildReadme(model, template).sections) {
        const texts = new Set(section.data.map(({ text }) => text));
        for (const value of values) {
          // En «Requisitos», «Python» es como se escribe `python`, que es el dato.
          const read = value.toLowerCase();
          const isRenamed = section.id === "requirements" && RENAMED.has(read) && texts.has(read);
          if (isShown(section.markdown, value) && !isRenamed) expect(texts).toContain(value);
        }
        for (const { text, sources } of section.data) {
          if (!RENAMED.has(text)) expect(section.markdown).toContain(text);
          expect(sources.length).toBeGreaterThan(0);
          for (const { path } of sources) expect(files).toContain(path);
        }
      }
    }
  });

  it.each(TEMPLATES)("R16: %s sale igual dos veces y sin tocar el modelo", async (template) => {
    const model = await modelOf(project);
    const before = JSON.stringify(model);
    const first = renderReadme(buildReadme(model, template).sections);
    expect(renderReadme(buildReadme(model, template).sections)).toBe(first);
    expect(JSON.stringify(model)).toBe(before);
  });
});

describe.each(["facts", "sample"])("%s: README esperado", (project) => {
  it.each(TEMPLATES)("%s", async (template) => {
    const { sections } = buildReadme(await modelOf(project), template);
    const written = renderReadme(sections.filter(({ included }) => included));
    await expect(written).toMatchFileSnapshot(`expected/readme-${project}-${template}.md`);
  });

  it("unido con el suyo, lo escrito a mano sigue igual", async () => {
    const model = await modelOf(project);
    const existing = fixtureFiles(project)["README.md"] ?? "";
    const sections = buildReadme(model, "complete").sections.filter(({ included }) => included);
    const entries = mergeReadme(existing, sections);
    const out = renderMerge(entries);
    let at = 0;
    for (const { existing: chunk } of entries) {
      if (!chunk) continue;
      at = out.indexOf(chunk.markdown, at);
      expect(at).toBeGreaterThanOrEqual(0);
      at += chunk.markdown.length;
    }
  });
});
