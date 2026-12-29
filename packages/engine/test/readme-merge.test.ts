// `mergeReadme` y `renderMerge`: R17 a R24 de la 2.2 y sus casos límite.
import * as fc from "fast-check";
import MarkdownIt from "markdown-it";
import { describe, expect, it } from "vitest";
import {
  buildReadme,
  mergeReadme,
  type ReadmeChoice,
  type ReadmeMergeEntry,
  type ReadmeSection,
  type ReadmeSectionId,
  type ReadmeTemplate,
  renderMerge,
  renderReadme,
} from "../src";
import { endpoint, found, list, modelOf, ONE_SECOND } from "./readme-helpers";

const FULL = modelOf(
  {
    name: found("taller", "package.json"),
    description: found("La API del taller", "package.json"),
    license: found("MIT", "package.json", "LICENSE"),
    stack: list([{ name: "Express", version: "^5", kind: "framework" }, "package.json"]),
    requirements: list([{ name: "node", range: ">=24" }, "package.json"]),
    packageManager: list([{ name: "npm", version: null }, "package-lock.json"]),
    install: list(["npm install", "package-lock.json"]),
    scripts: list([{ name: "dev", command: "tsx" }, "package.json"]),
    environment: list([{ name: "PORT", hasExample: true }, ".env.example"]),
    docker: list([{ kind: "service", name: "db" }, "compose.yaml"]),
    tests: list([{ framework: "Vitest", script: "test" }, "package.json"]),
    structure: list([{ path: "src", fileCount: 3 }, "src/a.ts"]),
  },
  { endpoints: [endpoint("GET", "/a", "src/a.ts")] },
);

const included = (model = FULL, template: ReadmeTemplate = "complete") =>
  buildReadme(model, template).sections.filter((section) => section.included);

const SECTIONS = included();

const merge = (existing: string, sections: readonly ReadmeSection[] = SECTIONS) =>
  mergeReadme(existing, sections);

const chunks = (entries: readonly ReadmeMergeEntry[]) =>
  entries.flatMap(({ existing }) => (existing ? [existing] : []));

const rebuilt = (entries: readonly ReadmeMergeEntry[]) =>
  chunks(entries)
    .map(({ markdown }) => markdown)
    .join("");

const headings = (entries: readonly ReadmeMergeEntry[]) =>
  chunks(entries).map(({ heading }) => heading);

const added = (entries: readonly ReadmeMergeEntry[]) =>
  entries.flatMap(({ existing, generated, choice }) =>
    !existing && generated && choice !== "existing" ? [generated.id] : [],
  );

const entryOf = (entries: readonly ReadmeMergeEntry[], id: ReadmeSectionId) => {
  const entry = entries.find(({ generated }) => generated?.id === id);
  if (!entry) throw new Error(id);
  return entry;
};

/** Qué título existente va con cada sección generada. */
const paired = (existing: string) =>
  Object.fromEntries(
    merge(existing).flatMap((entry) =>
      entry.existing && entry.generated
        ? [[entry.generated.id, entry.existing.heading] as const]
        : [],
    ),
  );

const covered = (existing: string) =>
  Object.fromEntries(
    merge(existing).flatMap(({ generated, coveredBy }) =>
      generated && coveredBy !== null ? [[generated.id, coveredBy.heading] as const] : [],
    ),
  );

const HAND = [
  "# Taller",
  "",
  "La API de nuestro taller.",
  "",
  "## Instalación",
  "",
  "```sh",
  "# instalar",
  "npm ci",
  "```",
  "",
  "## Pendiente",
  "",
  "- Explicar la API.",
  "",
].join("\n");

describe("R17: partir", () => {
  it("un trozo por título, y juntos son el original", () => {
    const entries = merge(HAND);
    expect(headings(entries)).toEqual(["Taller", "Instalación", "Pendiente"]);
    expect(rebuilt(entries)).toBe(HAND);
  });

  it("empareja la introducción y la instalación; lo demás se conserva", () => {
    expect(paired(HAND)).toEqual({ intro: "Taller", install: "Instalación" });
    const last = merge(HAND).find(({ existing }) => existing?.heading === "Pendiente");
    expect(last).toMatchObject({ generated: null, coveredBy: null, choice: "existing" });
  });

  it("cada entrada tiene un id único y estable", () => {
    const ids = merge(HAND).map(({ id }) => id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(merge(HAND).map(({ id }) => id)).toEqual(ids);
  });
});

describe("R19: dónde va lo añadido", () => {
  it("cada sección, detrás de la que la precede en la plantilla", () => {
    const order = merge(HAND).map(({ existing, generated }) => existing?.heading ?? generated?.id);
    expect(order).toEqual([
      "Taller",
      "stack",
      "requirements",
      "Instalación",
      "environment",
      "usage",
      "docker",
      "tests",
      "endpoints",
      "structure",
      "Pendiente",
      "license",
    ]);
  });

  it("sin la que la precede, detrás de la introducción", () => {
    const only = SECTIONS.filter(({ id }) => id === "license");
    const order = merge(HAND, only).map(
      ({ existing, generated }) => existing?.heading ?? generated?.id,
    );
    expect(order).toEqual(["Taller", "Instalación", "Pendiente", "license"]);
  });

  it("la licencia va al final aunque otra sección vaya detrás de ella en la lista", () => {
    const [license, usage] = ["license", "usage"].map((id) =>
      SECTIONS.find((section) => section.id === id),
    ) as [ReadmeSection, ReadmeSection];
    const order = merge("# t\n\n## Historia\n", [license, usage]).map(
      ({ existing, generated }) => existing?.heading ?? generated?.id,
    );
    expect(order).toEqual(["t", "usage", "Historia", "license"]);
  });

  it.each(["## Uso\n\n```\nx\n", "<!-- borrador\n"])(
    "si el último trozo se queda abierto, la licencia va delante de él: %j",
    (open) => {
      const out = renderMerge(merge(`# t\n\n${open}`));
      expect(out.indexOf("## Licencia")).toBeLessThan(out.indexOf(open));
    },
  );

  it("sin título ni texto antes del primer título, la introducción va al principio", () => {
    const existing = "## Licencia\n\nMIT\n";
    const [first] = merge(existing);
    expect(first?.generated?.id).toBe("intro");
    expect(renderMerge(merge(existing)).startsWith("# taller\n\n")).toBe(true);
    expect(renderMerge(merge(existing)).endsWith(`\n\n${existing}`)).toBe(true);
  });

  it("separa lo añadido con líneas en blanco, sin tocar lo de al lado", () => {
    const out = renderMerge(merge("# t\n## Uso\nx", SECTIONS.slice(0, 2)));
    expect(out).toBe(`# t\n\n${SECTIONS[1]?.markdown}\n\n## Uso\nx`);
  });

  it.each(["  ## Extra", "   Extra\n---", "  Extra\n  ==="])(
    "detrás de una lista añadida, %j sigue siendo un título",
    (next) => {
      const list = SECTIONS.filter(({ id }) => id === "requirements");
      const existing = `# t\n\nhola\n\n${next}\n\nx\n`;
      const out = renderMerge(merge(existing, list));
      // Lo que separa va en lo añadido.
      expect(out).toBe(`# t\n\nhola\n\n${list[0]?.markdown}\n\n<!-- -->\n\n${next}\n\nx\n`);
      expect(topHeadings(out)).toContain("Extra");
    },
  );

  it("tras una línea de espacios sin salto, lo añadido empieza en la suya", () => {
    const existing = "1. a\n   \n   ";
    const out = renderMerge(merge(existing, MARKED));
    expect(out).toContain(existing);
    expect(out).toContain("\n## ⟦license⟧");
    expect(out).not.toMatch(/ ## ⟦/);
  });

  it("sin sangría no hace falta separar", () => {
    const list = SECTIONS.filter(({ id }) => id === "requirements");
    expect(renderMerge(merge("# t\n\nhola\n\n## Extra\n", list))).not.toContain("<!--");
  });

  it("al final, detrás de un trozo sin salto, deja línea en blanco y acaba en salto", () => {
    const license = SECTIONS.filter(({ id }) => id === "license");
    expect(renderMerge(merge("# t\nx", license))).toBe(`# t\nx\n\n${license[0]?.markdown}\n`);
  });

  it.each(["\r\n", "\r", "\n"])("usa el salto de línea del README: %j", (eol) => {
    const existing = ["# Taller", "", "## Uso", "", "x", ""].join(eol);
    const out = renderMerge(merge(existing));
    expect(out).toContain(`## Tecnologías${eol}${eol}`);
    expect(out.replaceAll(eol, "")).not.toMatch(/[\r\n]/);
  });

  it("no se añade lo que no tiene ningún dato", () => {
    const sections = included(modelOf({ description: found("x", "package.json") }));
    const entries = merge("", sections);
    expect(added(entries)).toEqual(["intro"]);
    expect(entryOf(entries, "install").choice).toBe("existing");
  });
});

describe("R20: elegir", () => {
  const existing = "# Taller\n\n## Instalación\n\nnpm ci";
  const sections = SECTIONS.filter(({ id }) => id === "install");
  const [install] = sections as [ReadmeSection];
  const entries = merge(existing, sections);
  const { id } = entryOf(entries, "install");
  const choose = (choice: ReadmeChoice) => renderMerge(entries, new Map([[id, choice]]));

  it("por defecto manda lo escrito a mano", () => {
    expect(renderMerge(entries)).toBe(existing);
  });

  it("generated la sustituye, con línea en blanco delante", () => {
    expect(choose("generated")).toBe(`# Taller\n\n${install.markdown}\n`);
  });

  it("both deja la existente y, debajo, la generada", () => {
    expect(choose("both")).toBe(`${existing}\n\n${install.markdown}\n`);
  });

  it("en una solo generada, existing es no añadirla", () => {
    const only = merge("# Taller\n", sections);
    const entry = entryOf(only, "install");
    expect(entry.choice).toBe("generated");
    expect(renderMerge(only, new Map([[entry.id, "existing"]]))).toBe("# Taller\n");
  });

  it.each([
    "\uFEFFUn taller.\n",
    "\uFEFF# Taller\n",
    "\uFEFF## Instalación\nx\n",
    "\uFEFF---\na: 1\n---\nx\n",
  ])("la marca de orden no se pierde con ninguna elección: %j", (existing) => {
    const entries = merge(existing);
    for (const choice of ["generated", "both", "existing"] as const) {
      const out = renderMerge(entries, new Map(entries.map(({ id }) => [id, choice])));
      expect(out.startsWith("\uFEFF")).toBe(true);
      expect(out.lastIndexOf("\uFEFF")).toBe(0);
    }
  });

  it("un trozo solo existente se conserva siempre", () => {
    const entries = merge("## Otra cosa\n\nx\n", []);
    for (const choice of ["generated", "both", "existing"] as const) {
      const chosen = new Map(entries.map(({ id }) => [id, choice]));
      expect(renderMerge(entries, chosen)).toBe("## Otra cosa\n\nx\n");
    }
  });
});

describe("R21: por dónde se corta", () => {
  it.each([
    ["un solo #", "# T\n## A\n### a\n## B\n", ["T", "A", "B"]],
    ["varios #", "# T\n## a\n# Uso\n## b\n", ["T", "Uso"]],
    ["ningún #", "## A\n### a\n## B\n", ["A", "B"]],
    ["subrayados", "T\n===\n\nA\n---\nx\n", ["T", "A"]],
    ["subrayado de varias líneas", "x\n\nUn título\nlargo\n---\n", [null, "Un título largo"]],
    ["raya tras una línea en blanco", "# T\n\nx\n\n---\n", ["T"]],
    ["valla", "# T\n```bash\n# comentario\n## otro\n```\n## A\n", ["T", "A"]],
    ["valla de ondas", "# T\n~~~~\n## x\n~~~\n## y\n~~~~\n## A\n", ["T", "A"]],
    ["código con sangría", "# T\n\n    # x\n\n## A\n", ["T", "A"]],
    ["comentario", "# T\n<!--\n## x\n-->\n## A\n", ["T", "A"]],
    ["comentario tras otro en la línea", "# T\n<!-- a --> <!--\n## x\n-->\n## A\n", ["T", "A"]],
    ["details", "# T\n<details>\n\n## x\n\n</details>\n\n## A\n", ["T", "A"]],
    [
      "details anidados",
      "# T\n<details><details>\n\n</details>\n\n## x\n\n</details>\n\n## A\n",
      ["T", "A"],
    ],
    ["details en código en línea", "# T\n\nUsa `<details>` así.\n\n## A\n", ["T", "A"]],
    ["pre", "# T\n<pre>\n\n## x\n</pre>\n## A\n", ["T", "A"]],
    ["bloque de HTML", "<div>\n# x\n</div>\n\n## A\n", [null, "A"]],
    ["cita", "# T\n> ## x\n> y\n---\n## A\n", ["T", "A"]],
    ["lista", "# T\n- a\n\n  ## x\n---\n## A\n", ["T", "A"]],
    ["valla en una lista", "# T\n- ```sh\n  # x\n  ```\n## A\n", ["T", "A"]],
    ["valla sin cerrar en una lista", "# T\n- ```sh\n  x\n## A\n", ["T", "A"]],
    ["cabecera YAML", "---\ntitle: x\n# c\n---\n# T\n## A\n", [null, "T", "A"]],
    ["tabla y raya", "# T\n\n|a|b|\n|-|-|\n|1|2|\n---\n## A\n", ["T", "A"]],
    ["almohadilla sin espacio", "# T\n#no\n## A ##\n", ["T", "A"]],
    ["U+2028 no corta", "# T\n\nx\u2028## no\n## A\n", ["T", "A"]],
    ["comentario en un div", "<div>\n<!--\n\nx\n-->\n## A\n", [null, "A"]],
    ["lista numerada y valla", "# T\n1. a:\n  ```\n# x\n  ```\n## A\n", ["T", "A"]],
    ["número en mitad de un párrafo", "# T\nen\n2024. a\n   ```\n# x\n```\n## A\n", ["T", "A"]],
    ["raya al principio", "---\n\n## A\n\n---\n## B\n", [null, "A", "B"]],
    ["details dentro de una cita", "# T\n> <details>\n\n## A\n", ["T", "A"]],
    ["cierre escapado", "# T\n<details>\n\n\\</details>\n\n## x\n", ["T"]],
    [
      "tras una lista de doce niveles",
      `# T\n${Array.from({ length: 12 }, (_, at) => `${"  ".repeat(at)}- a\n`).join("")}\n## A\n`,
      ["T", "A"],
    ],
    ["citas dentro de citas", "# T\n> a\n> > > b\nc\n> > > ```\n> > > # x\n\n## A\n", ["T", "A"]],
    [
      "una raya con un espacio raro detrás no cierra la cabecera",
      "---\n## B\n---\u00a0\n## A\n",
      [null, "B", "A"],
    ],
  ])("%s", (_, existing, expected) => {
    const entries = merge(existing);
    expect(headings(entries)).toEqual(expected);
    expect(rebuilt(entries)).toBe(existing);
  });
});

describe("R22: títulos conocidos", () => {
  it.each([
    ["install", "Instalación"],
    ["install", "INSTALACION"],
    ["install", "🚀 Instalación"],
    ["install", ":rocket: Installation"],
    ["install", "2. Instalación (local)"],
    ["install", "Puesta en marcha"],
    ["install", "Getting started"],
    ["install", "**Setup**"],
    ["usage", "Uso"],
    ["usage", "Usage"],
    ["usage", "Ejecutar en local"],
    ["usage", "Cómo ejecutarlo"],
    ["usage", "Arrancar"],
    ["usage", "Arrancar la web"],
    ["usage", "Cómo ejecutar la aplicación"],
    ["usage", "Running the project locally"],
    ["install", "Instalar el proyecto"],
    ["structure", "Estructura actual"],
    ["tests", "Cómo probarlo"],
    ["stack", "Tech stack"],
    ["stack", "[Tecnologías](#tecnologias)"],
    ["environment", "Variables de entorno"],
    ["environment", "Configuration"],
    ["docker", "Con Docker"],
    ["tests", "Tests"],
    ["tests", "Pruebas"],
    ["license", "Licencia"],
    ["license", "License"],
    ["requirements", "Requisitos previos"],
    ["structure", "Estructura del proyecto"],
    ["endpoints", "API"],
    ["license", "MIT License"],
    ["license", "Licencia MIT"],
    ["license", "Apache License 2.0"],
    ["license", "Apache-2.0 License"],
    ["license", "GPL-3.0 License"],
    ["license", "Licencia BSD 3-Clause"],
    ["license", "Licencia CC BY-SA 4.0"],
    ["tests", "Run the tests"],
    ["tests", "Running tests"],
    ["tests", "Running the tests"],
    ["tests", "Cómo ejecutar los tests"],
    ["tests", "Lanzar las pruebas"],
    ["install", "Instalación local"],
    ["install", "Instalación rápida"],
    ["install", "Puesta en marcha en local"],
    ["install", "Arranque rápido"],
    ["usage", "Arrancar en local"],
    ["usage", "Ejecución en local"],
    ["usage", "Levantar en local"],
    ["usage", "Cómo se usa"],
    ["usage", "Cómo arrancarlo"],
    ["usage", "Run the project"],
  ])("%s: %s", (id, title) => {
    expect(paired(`# Taller\n\n## ${title}\n\nx\n`)).toMatchObject({ [id]: expect.any(String) });
  });

  it.each([
    "Uso de cookies",
    "Uso de la API externa",
    "Licencia de las imágenes",
    "Instalación eléctrica",
    "Pruebas de concepto",
    "Resultados de los tests",
    "MIT",
    "Local",
    "La licencia del arroz",
  ])("%s no es de ninguna sección", (title) => {
    expect(paired(`# Taller\n\n## ${title}\n\nx\n`)).toEqual({ intro: "Taller" });
    expect(covered(`# Taller\n\n## ${title}\n\nx\n`)).toEqual({});
  });

  it("un título que no dice nada de eso no se empareja", () => {
    expect(paired("# T\n\n## Contribuir\n\n## Historia del usuario\n")).toEqual({ intro: "T" });
  });

  it("uno puede cubrir varias secciones", () => {
    const existing = "# T\n\n## Instalar y probar\n\nx\n";
    expect(paired(existing)).toEqual({ intro: "T", install: "Instalar y probar" });
    expect(covered(existing)).toEqual({ tests: "Instalar y probar" });
    expect(added(merge(existing))).not.toContain("tests");
  });

  it("con varios #, el primero es el título si no es el de una sección", () => {
    expect(paired("# Taller\n# Uso\n")).toEqual({ intro: "Taller", usage: "Uso" });
    expect(paired("# Instalación\n# Uso\n")).toEqual({ install: "Instalación", usage: "Uso" });
  });

  it.each([
    "---\ntitle: x\n---\n",
    "<!-- markdownlint-disable -->\n",
    "---\na: 1\n---\n\n<!--\nnota\n-->\n\n",
  ])("la cabecera y los comentarios del principio van en su trozo: %j", (preamble) => {
    const existing = `${preamble}## Uso\nx\n`;
    const entries = merge(existing);
    expect(chunks(entries)[0]).toEqual({ heading: null, markdown: preamble });
    expect(entries[0]?.generated).toBeNull();
    // La introducción generada va detrás: una cabecera YAML tiene que seguir siendo lo primero.
    expect(added(entries)).toContain("intro");
    expect(renderMerge(entries).startsWith(`${preamble.trimEnd()}\n\n# taller`)).toBe(true);
    expect(rebuilt(entries)).toBe(existing);
  });

  it("detrás de la cabecera, el texto suelto sí es la introducción", () => {
    const [header, intro] = merge("<!-- a -->\n\nUn taller.\n\n## Uso\n");
    expect(header).toMatchObject({ generated: null });
    expect(intro).toMatchObject({
      existing: { heading: null, markdown: "Un taller.\n\n" },
      generated: { id: "intro" },
    });
  });

  it("sin #, la introducción es el texto de antes del primer título", () => {
    const [first] = merge("Un taller.\n\n## Uso\n");
    expect(first).toMatchObject({
      existing: { heading: null, markdown: "Un taller.\n\n" },
      generated: { id: "intro" },
    });
  });
});

describe("R23: un tema dentro de otra sección", () => {
  it("la generada no se añade y dice cuál la cubre", () => {
    const existing = "# T\n\n## Puesta en marcha\n\n### Con Docker\n\nx\n";
    expect(covered(existing)).toMatchObject({ docker: "Con Docker" });
    expect(entryOf(merge(existing), "docker")).toMatchObject({
      existing: null,
      choice: "existing",
    });
  });

  it("dice también qué entrada lo lleva", () => {
    const entries = merge("# T\n\n## Historia\n\n## Puesta en marcha\n\n### Con Docker\n");
    const { coveredBy } = entryOf(entries, "docker");
    const own = entries.find(({ id }) => id === coveredBy?.entryId);
    expect(coveredBy?.heading).toBe("Con Docker");
    expect(own?.existing?.heading).toBe("Puesta en marcha");
  });

  it("vale un título plegado en un details", () => {
    const existing = "# T\n<details>\n\n## Docker\n\n</details>\n";
    expect(covered(existing)).toEqual({ docker: "Docker" });
  });

  it("no vale un título dentro de código", () => {
    expect(covered("# T\n```\n## Docker\n```\n")).toEqual({});
  });
});

describe("R24: nada cae dentro de algo sin cerrar", () => {
  it.each([
    ["una valla", "```sh\nnpm ci\n"],
    ["un comentario", "<!-- borrador\n"],
    ["un details", "<details>\n\n"],
    ["un pre", "<pre>\n"],
    ["una instrucción de PHP", "<?php\n"],
    ["un comentario en un div", "<div>\n<!--\n\nx\n"],
    ["una valla a tres espacios de un número de dos cifras", "10. a\n   ```\n"],
  ])("%s: va antes de ese trozo", (_, open) => {
    const last = `## Instalación\n\n${open}`;
    const existing = `# T\n\n${last}`;
    const out = renderMerge(merge(existing));
    expect(out.endsWith(`\n\n${last}`)).toBe(true);
    expect(added(merge(existing)).length).toBeGreaterThan(0);
  });

  it("también con both", () => {
    const existing = "# T\n\n## Uso\n\n```\nx\n";
    const entries = merge(existing);
    const { id, generated } = entryOf(entries, "usage");
    const out = renderMerge(entries, new Map([[id, "both"]]));
    expect(out.indexOf(generated?.markdown ?? "?")).toBeLessThan(out.indexOf("## Uso\n\n```\nx"));
    expect(out.endsWith("## Uso\n\n```\nx\n")).toBe(true);
  });

  it("si todo el README es un trozo abierto, va delante", () => {
    for (const existing of ["```\nx", "\uFEFF```\nx"]) {
      const out = renderMerge(merge(existing));
      expect(out.endsWith("\n\n```\nx")).toBe(true);
      expect(out.startsWith(existing.startsWith("\uFEFF") ? "\uFEFF## " : "## ")).toBe(true);
    }
  });
});

describe("casos límite", () => {
  it.each(["", "   ", "\n\n", "\uFEFF", "  \r\n"])(
    "%j: se conserva y se añade todo lo que tiene datos",
    (existing) => {
      const entries = merge(existing);
      expect(added(entries)).toEqual(SECTIONS.map(({ id }) => id));
      expect(rebuilt(entries)).toBe(existing);
      expect(renderMerge(entries).startsWith(existing)).toBe(true);
    },
  );

  it("sin nada antes, lo añadido es el README generado", () => {
    expect(renderMerge(merge(""))).toBe(renderReadme(SECTIONS));
  });

  it("sin títulos, un solo trozo que es la introducción", () => {
    const [first, ...rest] = merge("Solo un párrafo.");
    expect(first).toMatchObject({
      existing: { heading: null, markdown: "Solo un párrafo." },
      generated: { id: "intro" },
    });
    expect(chunks(rest)).toEqual([]);
  });

  it("dos «Instalación»: se empareja la primera", () => {
    const existing = "# T\n## Instalación\nuno\n## Instalación\ndos\n";
    const entries = merge(existing);
    expect(entryOf(entries, "install").existing?.markdown).toBe("## Instalación\nuno\n");
    expect(chunks(entries)).toHaveLength(3);
  });

  it("con BOM y sin título, lo añadido va detrás de la marca", () => {
    const existing = "\uFEFF## Uso\r\n";
    const out = renderMerge(merge(existing));
    expect(out.startsWith("\uFEFF# taller\r\n")).toBe(true);
    expect(out).toContain("\r\n\r\n## Uso\r\n");
  });

  it("con BOM, las palabras del título del documento tampoco son un tema", () => {
    expect(covered("\uFEFF# Docker\n")).toEqual({});
    expect(added(merge("\uFEFF# Docker\n"))).toContain("docker");
  });

  it.each(["essential", "complete", "portfolio"] as const)(
    "un README que ya generó Glosa (%s): no se añade nada",
    (template) => {
      for (const model of [FULL, modelOf()]) {
        const sections = included(model, template);
        const written = renderReadme(sections);
        const entries = merge(written, sections);
        expect(added(entries)).toEqual([]);
        expect(renderMerge(entries)).toBe(written);
        expect(entries.filter(({ existing }) => !existing)).toEqual([]);
      }
    },
  );
});

/** Trozos de Markdown que abren, cierran y confunden. */
const PIECES = fc.constantFrom(
  "# a",
  "## Instalación",
  "## Uso",
  "### Docker",
  "Título",
  "---",
  "===",
  "```",
  "```sh",
  "~~~",
  "<!--",
  "-->",
  "<details>",
  "</details>",
  "<div>",
  "<pre>",
  "> cita",
  "- lista",
  "  sangrado",
  "    código",
  "texto",
  "",
  "   ",
  "\uFEFF",
  "1. a",
  "10. a",
  "2024. b",
  "  ```",
  "   ```",
  "  ~~~",
  "<!--\n\nx\n-->",
  '<div align="center">\n<!--\n\nlogo\n-->',
  "<div>\n<!--",
  "---\ntitle: x\n---",
  "  ## Extra",
  "|a|b|\n|-|-|",
);

const README = fc
  .tuple(
    fc.constantFrom("", "\uFEFF"),
    fc.array(fc.tuple(PIECES, fc.constantFrom("\n", "\r\n", "\r", "")), { maxLength: 30 }),
  )
  .map(([bom, lines]) => bom + lines.map(([line, eol]) => line + eol).join(""));

const CHOICES = fc.array(fc.constantFrom<ReadmeChoice>("existing", "generated", "both"), {
  minLength: 1,
  maxLength: 20,
});

/** Que cada uno de `parts` esté en `text`, sin pisarse y en orden. */
function containsInOrder(text: string, parts: readonly string[]): boolean {
  let at = 0;
  for (const part of parts) {
    const found = text.indexOf(part, at);
    if (found < 0) return false;
    at = found + part.length;
  }
  return true;
}

/** Secciones que no se pueden confundir con nada del README. */
const MARKED = SECTIONS.map((section) => ({ ...section, markdown: `## ⟦${section.id}⟧` }));

/** El juez de R24 es `markdown-it`, llamado desde aquí y sin pasar por el código probado. */
const JUDGE = new MarkdownIt("commonmark").enable("table");

/** Sus títulos de nivel 0. La marca de orden y la cabecera YAML no son Markdown. */
function topHeadings(markdown: string): Set<string> {
  const text = markdown
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .replace(/^---[ \t]*\n(?![ \t]*\n)(?:.*\n)*?(?:---|\.\.\.)[ \t]*(?:\n|$)/, "");
  const tokens = JUDGE.parse(text, {});
  return new Set(
    tokens.flatMap((token, at) =>
      token.type === "heading_open" && token.level === 0 ? [tokens[at + 1]?.content ?? ""] : [],
    ),
  );
}

/**
 * Si lo que va detrás de `before` quedaría en la página plegado en un `<details>` o dentro de un
 * comentario: `markdown-it` lo da como título aunque no se vea.
 */
function isSwallowed(before: string): boolean {
  const text = before
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .replace(/^---[ \t]*\n(?![ \t]*\n)(?:.*\n)*?(?:---|\.\.\.)[ \t]*(?:\n|$)/, "");
  const lines = text.split("\n");
  let details = 0;
  let quotes = 0;
  for (const { type, content, map } of JUDGE.parse(text, {})) {
    if (type === "blockquote_open") quotes += 1;
    if (type === "blockquote_close") quotes -= 1;
    // Lo de una cita se cierra con ella.
    if (quotes > 0 || (type !== "html_block" && type !== "inline")) continue;
    // En un párrafo, lo que va en código no es HTML.
    const html = type === "inline" ? JUDGE.renderInline(content) : content;
    const visible = html.replace(/<!--(?:>|->|[\s\S]*?-->)/g, "");
    const open = visible.indexOf("<!--");
    if (open >= 0 && map && !lines.slice(map[1]).join("\n").includes("-->")) return true;
    const shown = open < 0 ? visible : visible.slice(0, open);
    for (const [, closing] of shown.matchAll(/<(\/?)details(?![-\w])/gi)) {
      details = closing ? Math.max(details - 1, 0) : details + 1;
    }
  }
  return details > 0;
}

describe("el juez de R24", () => {
  it.each([
    ["<details>\n\n", true],
    ["<details>\n\nx\n\n</details>\n", false],
    ["Usa `<details>` así.\n", false],
    ["```\n<details>\n```\n", false],
    ["<div>\n<!--\n\n", true],
    ["<div>\n<!--\n\nx\n-->\n", false],
    ["<!-- <details> -->\n", false],
    // La línea sigue en la cita, y con ella se cierra.
    ["> cita\n--><details>\n", false],
  ])("%j: %s", (before, expected) => {
    expect(isSwallowed(before)).toBe(expected);
  });
});

/**
 * El resultado es, en orden, cada trozo existente tal cual y cada sección añadida entre los
 * separadores que le hacen falta. Quitando lo añadido queda el original (R18).
 */
function checkDefault(existing: string): void {
  const entries = merge(existing, MARKED);
  const eol = eolOf(existing);
  const out = renderMerge(entries);
  const pieces = entries.flatMap(({ existing: own, generated, choice }) => {
    if (own) return [{ text: own.markdown, isAdded: false }];
    return choice === "existing" ? [] : [{ text: generated?.markdown ?? "", isAdded: true }];
  });
  let at = 0;
  let kept = "";
  for (const [index, { text, isAdded }] of pieces.entries()) {
    if (!isAdded) {
      expect(out.slice(at, at + text.length)).toBe(text);
      kept += text;
      at += text.length;
      continue;
    }
    while (out.startsWith(eol, at)) at += eol.length;
    expect(out.slice(at, at + text.length)).toBe(text);
    at += text.length;
    const after = index === pieces.length - 1 ? eol : eol + eol;
    expect(out.slice(at, at + after.length)).toBe(after);
    at += after.length;
  }
  expect(at).toBe(out.length);
  expect(kept).toBe(existing);
  // R24: cada sección añadida sigue siendo un título, no ha caído dentro de nada.
  const seen = topHeadings(out);
  for (const { existing: own, generated, choice } of entries) {
    if (own || !generated || choice === "existing") continue;
    expect(seen).toContain(`⟦${generated.id}⟧`);
    expect(isSwallowed(out.slice(0, out.indexOf(`## ⟦${generated.id}⟧`)))).toBe(false);
  }
}

describe("R17, R18 y R20 con README al azar", () => {
  const sources = fc.oneof(README, fc.string({ unit: "binary" }));

  it("los trozos dan el original y lo añadido se puede quitar", async () => {
    await fc.assert(fc.property(sources, checkDefault), { numRuns: 1000 });
  });

  it("fallo 15: la semilla que fallaba a veces", async () => {
    const seed = { seed: 840946091, path: "864:0:2:0:2:7:8:9", endOnFailure: true };
    await fc.assert(fc.property(sources, checkDefault), seed);
  });

  it("con cualquier elección, lo que se conserva sigue igual y en orden", async () => {
    await fc.assert(
      fc.property(README, CHOICES, (existing, choices) => {
        const entries = merge(existing, MARKED);
        const chosen = new Map(
          entries.map(({ id }, at) => [id, choices[at % choices.length] as ReadmeChoice]),
        );
        const out = renderMerge(entries, chosen);
        const kept = entries.flatMap(({ id, existing: own, generated }) =>
          own && !(generated && chosen.get(id) === "generated") ? [own.markdown] : [],
        );
        expect(containsInOrder(out, kept)).toBe(true);
      }),
      { numRuns: 500 },
    );
  });
});

function eolOf(text: string): string {
  return /\r\n|\r|\n/.exec(text)?.[0] ?? "\n";
}

describe("R25: un README hostil de 1 MB se une en 1 s", () => {
  const MB = 1024 * 1024;
  const fill = (unit: string) => unit.repeat(Math.floor(MB / unit.length));
  /** Líneas distintas hasta llenar 1 MB. */
  function distinct(line: (at: number) => string): string {
    const lines: string[] = [];
    for (let at = 0, size = 0; size < MB; at += 1) {
      const text = line(at);
      size += text.length;
      lines.push(text);
    }
    return lines.join("");
  }

  it.each([
    ["miles de títulos", fill("# a\n")],
    ["miles de títulos iguales", fill("## Instalación\n")],
    ["miles de títulos distintos", distinct((at) => `# t${at}\n`)],
    ["títulos largos con muchas partes", distinct((at) => `## ${at}${"/a".repeat(96)}\n`)],
    ["títulos distintos con varias partes", distinct((at) => `## Uso y ${at} (x) [y](z)\n`)],
    ["miles de subrayados", fill("a\n=\n")],
    ["miles de vallas", fill("```a\n")],
    ["vallas que se abren y se cierran", fill("```\nx\n```\n## a\n")],
    ["miles de details sin cerrar", fill("<details>\n\n")],
    ["details en una línea", fill("<details>")],
    ["comentarios en una línea", fill("<!--x-->")],
    ["menores en una línea", fill("<")],
    ["acentos graves", `<${fill("`")}`],
    ["tiras de acentos", `<${fill("` `` ")}`],
    ["una línea sola", `# ${fill("(")}`],
    ["paréntesis y emojis en títulos", fill(`## ${"(".repeat(100)}🚀\n`)],
    ["un párrafo enorme y su subrayado", `${fill("a\n")}===\n`],
    ["marcas de lista", fill("- ")],
    ["líneas en blanco", fill("\n")],
    ["retornos", fill("\r")],
    ["cabecera YAML sin cerrar", `---\n${fill("a: 1\n")}`],
    ["una tabla enorme", `|a|b|\n|-|-|\n${fill("|1|2|\n")}`],
    [
      "una tabla de muchas columnas",
      `${fill("|a").slice(0, MB / 3)}|\n${fill("|-").slice(0, MB / 3)}|\n${fill("x\n").slice(0, MB / 3)}`,
    ],
    ["miles de tablas", fill("|a|\n|-|\n|1|\n\n")],
    ["listas anidadas", distinct((at) => `${"  ".repeat(at % 30)}- a\n`)],
    ["listas numeradas y vallas", fill("1. a\n  ```\n")],
    ["citas anidadas", fill(`${">".repeat(100)} a\n`)],
    ["una cita de una línea", fill(">")],
    ["comentarios en un div sin cerrar", fill("<div>\n<!--\n\n")],
    ["comentarios que se reabren", fill("<!-- a --> <!--\n")],
    ["referencias", distinct((at) => `[a${at}]: /b\n`)],
    ["una referencia sin cerrar", `[${fill("a\n")}`],
    ["sangrías con tabulador", fill("\t- a\n  \tb\n")],
    ["citas hondas y líneas que las siguen", `${">".repeat(100)} a\n${fill("b\n")}`],
    ["citas y listas alternas", `${"- > ".repeat(50)}a\n${fill("b\n")}`],
  ])("%s", (_, existing) => {
    const started = performance.now();
    const entries = merge(existing);
    renderMerge(entries);
    expect(performance.now() - started).toBeLessThan(ONE_SECOND);
    expect(rebuilt(entries).length).toBe(existing.length);
  });
});
