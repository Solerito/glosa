// El README por secciones (R1 a R16 de la 2.2): qué lleva cada plantilla y cómo se une.
import type { ProjectModel } from "../../model/project";
import { install, nodeManagers, tests, usage } from "./commands";
import type { Draft } from "./draft";
import { byHand, intro, license } from "./intro";
import { docker, endpoints, environment, structure } from "./project-shape";
import { requirements, stack } from "./technology";
import { README_TEXTS as TEXTS, TITLES } from "./texts";
import type { ReadmeDocument, ReadmeSection, ReadmeSectionId, ReadmeTemplate } from "./types";

/** En el orden de la tabla de R3, que es el de las que una plantilla no usa. */
const SECTIONS: ReadmeSectionId[] = [
  "intro",
  "demo",
  "stack",
  "decisions",
  "requirements",
  "install",
  "environment",
  "usage",
  "docker",
  "tests",
  "endpoints",
  "structure",
  "license",
];

const TEMPLATES: Record<ReadmeTemplate, ReadmeSectionId[]> = {
  essential: ["intro", "requirements", "install", "environment", "usage", "license"],
  complete: [
    "intro",
    "stack",
    "requirements",
    "install",
    "environment",
    "usage",
    "docker",
    "tests",
    "endpoints",
    "structure",
    "license",
  ],
  portfolio: [
    "intro",
    "demo",
    "stack",
    "decisions",
    "requirements",
    "install",
    "usage",
    "tests",
    "structure",
    "license",
  ],
};

/** Las que entran aunque no haya datos, con su pendiente a la vista (R3). */
const ALWAYS = new Set<ReadmeSectionId>([
  "intro",
  "demo",
  "decisions",
  "install",
  "usage",
  "license",
]);

export function buildReadme(model: ProjectModel, template: ReadmeTemplate): ReadmeDocument {
  const used = TEMPLATES[template];
  const managerOf = nodeManagers(model);
  const drafts: Record<Exclude<ReadmeSectionId, "intro">, () => Draft> = {
    demo: () => byHand(TEXTS.noDemo),
    stack: () => stack(model),
    decisions: () => byHand(TEXTS.noDecisions),
    requirements: () => requirements(model),
    install: () => install(model, managerOf),
    environment: () => environment(model),
    usage: () => usage(model, managerOf),
    docker: () => docker(model),
    tests: () => tests(model, managerOf),
    endpoints: () => endpoints(model),
    structure: () => structure(model),
    license: () => license(model),
  };
  const section = (id: ReadmeSectionId): ReadmeSection => {
    const always = used.includes(id) && ALWAYS.has(id);
    let built: ReadmeSection;
    if (id === "intro") {
      const { draft, title, heading } = intro(model);
      built = draft.section(id, title, heading, always);
    } else {
      built = drafts[id]().section(id, TITLES[id], `## ${TITLES[id]}`, always);
    }
    return { ...built, included: used.includes(id) && built.included };
  };
  const unused = SECTIONS.filter((id) => !used.includes(id));
  return { template, sections: [...used, ...unused].map(section) };
}

/** Sin las líneas en blanco de los bordes; la sangría de la primera se queda. */
export function trimBlankLines(markdown: string): string {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  let start = 0;
  let end = lines.length;
  while (start < end && (lines[start] as string).trim() === "") start += 1;
  while (end > start && (lines[end - 1] as string).trim() === "") end -= 1;
  return lines.slice(start, end).join("\n");
}

export function renderReadme(sections: readonly { markdown: string }[]): string {
  const blocks = sections.map(({ markdown }) => trimBlankLines(markdown)).filter(Boolean);
  return blocks.length === 0 ? "" : `${blocks.join("\n\n")}\n`;
}
