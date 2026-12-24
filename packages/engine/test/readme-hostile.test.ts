// El texto del proyecto no rompe el documento ni mete nada activo (R14), ningún valor de entorno
// sale (R15) y los topes de la 2.1 llenos se escriben a tiempo (R25).
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { buildReadme, type ProjectModel, renderReadme } from "../src";
import { analyze } from "./analyze-helpers";
import { endpoint, found, list, modelOf, ONE_SECOND, sectionOf } from "./readme-helpers";

/** Lo que queda de una línea sin sus códigos ni sus signos escapados. */
function bare(line: string): string {
  let out = "";
  let at = 0;
  while (at < line.length) {
    const char = line.charAt(at);
    if (char === "\\") {
      // Un signo escapado no es nada, pero separa lo que tiene a los lados.
      out += "_";
      at += 2;
    } else if (char === "`") {
      let end = at;
      while (line.charAt(end) === "`") end += 1;
      const fence = line.slice(at, end);
      const closer = new RegExp(`(?<!\`)${fence}(?!\`)`, "g");
      closer.lastIndex = end;
      at = closer.test(line) ? closer.lastIndex : end;
    } else {
      out += char;
      at += 1;
    }
  }
  return out;
}

function outsideFences(markdown: string): string[] {
  const lines: string[] = [];
  let fence = "";
  for (const line of markdown.split("\n")) {
    const run = /^(`{3,})/.exec(line)?.[1];
    if (fence) {
      if (line === fence) fence = "";
    } else if (run && !line.slice(run.length).includes("`")) fence = run;
    else lines.push(line);
  }
  if (fence) lines.push("VALLA SIN CERRAR");
  return lines;
}

const HEADINGS = new Set(
  [
    ...["Demo", "Tecnologías", "Decisiones técnicas", "Requisitos", "Instalación"],
    ...["Variables de entorno", "Uso", "Docker", "Pruebas", "Endpoints", "Estructura", "Licencia"],
  ].map((title) => `## ${title}`),
);

function check(model: ProjectModel): void {
  const markdown = renderReadme(buildReadme(model, "complete").sections);
  const lines = outsideFences(markdown);
  expect(lines).not.toContain("VALLA SIN CERRAR");
  expect(markdown).not.toContain("\r");
  const [first, ...rest] = lines;
  expect(first).toMatch(/^# /);
  for (const line of rest) {
    if (line.startsWith("#")) {
      if (!line.startsWith("### En ")) expect(HEADINGS).toContain(line);
    }
    expect(line).not.toMatch(/^(~~~|\s*(=+|-{2,})\s*$| {4})/);
    const text = bare(line);
    expect(text).not.toContain("<");
    expect(text).not.toContain("![");
    expect(text).not.toMatch(/\]\((?!https?:|mailto:|LICENSE)/i);
    // Los signos de lista que escribe Glosa, y ninguno detrás.
    expect(line).not.toMatch(/^- ([-*+] |\d+[.)] |#|>)/);
  }
  // Ninguna fila de una tabla gana ni pierde columnas.
  let columns = 0;
  for (const line of lines) {
    if (!line.startsWith("|")) {
      columns = 0;
      continue;
    }
    const cells = line.split(/(?<!\\)\|/).length;
    columns ||= cells;
    expect(`${cells} ${line}`).toBe(`${columns} ${line}`);
  }
}

/** Un modelo con `text` en cada sitio donde hay texto del proyecto. */
function everywhere(text: string): ProjectModel {
  const folder = text.replace(/[\\/]/g, "_") || "x";
  const manifest = `${folder}/package.json`;
  return modelOf(
    {
      name: found(text, "package.json"),
      description: found(text, "package.json"),
      license: found(text, "package.json"),
      stack: list(
        [{ name: text, version: text, kind: "tool" }, manifest],
        [{ name: text, version: null, kind: "language" }, "package.json"],
      ),
      requirements: list([{ name: text, range: text }, manifest]),
      packageManager: list(
        [{ name: text, version: text }, manifest],
        [{ name: "npm", version: text }, "package-lock.json"],
      ),
      install: list([text, manifest], [text + text, "package-lock.json", true]),
      scripts: list([{ name: text, command: text }, manifest, true]),
      environment: list(
        [{ name: text, hasExample: true }, `${folder}/.env.example`],
        [{ name: text, hasExample: false }, `${folder}/compose.yaml`],
      ),
      docker: list(
        [{ kind: "service", name: text }, `${folder}/compose.yaml`],
        [{ kind: "dockerfile", name: `${folder}/Dockerfile` }, `${folder}/Dockerfile`],
      ),
      tests: list([{ framework: text, script: text }, manifest]),
      structure: list([{ path: folder, fileCount: 2 }, manifest]),
    },
    { name: text, endpoints: [endpoint("GET", text, manifest, "ambiguous")] },
  );
}

const HOSTILE = [
  "# x",
  "</details>",
  "<details>",
  "![x](http://e.test/a.png)",
  "[x](javascript:alert(1))",
  "uno\n\n## dos\n---",
  "a | b \\| c",
  "```",
  "``a`",
  "~~~",
  "<!--",
  "<script>alert(1)</script>",
  "- a",
  "1. a",
  "> a",
  "===",
  "    código",
  "$(rm -rf /)",
  "a b\tñ",
  "x #",
  "http://e.test",
  "&lt;",
  "[^1]: a",
  "\u0000\u001b\ud800",
  "a\r\nb c",
];

describe("R14: texto hostil", () => {
  it.each(HOSTILE)("%j en cada campo", (text) => check(everywhere(text)));

  it("mezclas al azar", async () => {
    const pieces = fc.constantFrom(...HOSTILE, " ", "\n", "`", "\\", "|", "[", "]", "(", ")", "!");
    const text = fc
      .oneof(fc.array(pieces, { maxLength: 8 }), fc.array(fc.string(), { maxLength: 3 }))
      .map((parts) => parts.join(""));
    await fc.assert(
      fc.property(text, (value) => check(everywhere(value))),
      { numRuns: 300 },
    );
  });

  it("la descripción va en un párrafo y la imagen no se ve", () => {
    const description = "# t\n\n![x](http://e.test/a.png) </details> [y](javascript:z)";
    const section = sectionOf(
      modelOf({
        name: found("a", "package.json"),
        description: found(description, "package.json"),
      }),
      "intro",
    );
    expect(section.markdown).toBe(
      "# a\n\n\\# t \\![x](http://e.test/a.png) &lt;/details&gt; \\[y\\](javascript:z)",
    );
    expect(section.data[1]?.text).toBe(description);
  });

  it("una carpeta rara se nombra en el texto y no entra en ningún comando", () => {
    const folder = "mi carpeta ñ $(x)";
    const model = modelOf({
      install: list(["npm install", `${folder}/package-lock.json`]),
      scripts: list([{ name: "dev", command: "vite" }, `${folder}/package.json`]),
      packageManager: list([{ name: "npm", version: null }, `${folder}/package-lock.json`]),
    });
    const markdown = renderReadme(buildReadme(model, "complete").sections);
    expect(markdown).toContain(`### En \`${folder}\``);
    expect(markdown).toContain("```sh\nnpm install\n```");
    expect(markdown).toContain("| `npm run dev` | `vite` |");
  });
});

describe("R15: ningún valor de entorno", () => {
  it("del entorno solo salen los nombres", () => {
    const environment = list([
      { name: "TOKEN", hasExample: true, value: "CENTINELA" } as {
        name: string;
        hasExample: boolean;
      },
      ".env.example",
    ]);
    const model = modelOf({ environment });
    for (const template of ["essential", "complete", "portfolio"] as const) {
      expect(JSON.stringify(buildReadme(model, template))).not.toContain("CENTINELA");
    }
  });

  it("tampoco de un proyecto analizado, con un valor en cada sitio", async () => {
    const { model } = await analyze({
      ".env": "TOKEN=CENTINELA\n",
      ".env.example": 'PORT=CENTINELA\nKEY="CENTINELA\nCENTINELA"\n',
      "package.json": JSON.stringify({
        name: "a",
        scripts: {
          dev: "TOKEN=CENTINELA node src/a.js --password=CENTINELA",
          db: "mysql -u root:CENTINELA",
        },
      }),
      "compose.yaml":
        "services:\n  db:\n    image: x\n    environment:\n      PASS: CENTINELA\n" +
        // biome-ignore lint/suspicious/noTemplateCurlyInString: es un valor por defecto de Compose
        "      OTHER: ${OTHER:-CENTINELA}\n",
      "src/a.js": 'export const token = process.env.API_TOKEN ?? "CENTINELA";\n',
    });
    // Que el proyecto tenga de verdad lo que se busca.
    expect(model.facts.environment.status).toBe("found");
    expect(model.facts.scripts.status).toBe("found");
    for (const template of ["essential", "complete", "portfolio"] as const) {
      const document = buildReadme(model, template);
      expect(JSON.stringify(document)).not.toContain("CENTINELA");
      expect(renderReadme(document.sections)).toContain("`PORT`");
    }
  });
});

describe("R25: con los topes de la 2.1 llenos", () => {
  const many = Array.from({ length: 10_000 }, (_, at) => at);
  const items = <T>(value: (at: number) => T, path: (at: number) => string) =>
    list(...many.map((at): [T, string] => [value(at), path(at)]));
  const folder = (at: number) => `p${at % 200}`;
  const manifest = (at: number) => `${folder(at)}/a/b/c/package.json`;

  it("un mismo dato en 10.000 carpetas también", () => {
    const paths = many.map((at) => `p${at}/package.json`);
    const model = modelOf({
      requirements: list([{ name: "node", range: ">=24" }, paths]),
      stack: list(
        [{ name: "React", version: "1", kind: "framework" }, paths],
        [{ name: "React", version: "2", kind: "framework" }, paths],
      ),
      packageManager: list([{ name: "npm", version: null }, paths]),
    });
    const started = performance.now();
    renderReadme(buildReadme(model, "complete").sections);
    expect(performance.now() - started).toBeLessThan(ONE_SECOND);
  });

  it("se escribe en menos de 1 s", () => {
    const model = modelOf(
      {
        stack: items((at) => ({ name: `t${at}`, version: "1", kind: "tool" as const }), manifest),
        requirements: items((at) => ({ name: "node", range: `${at}` }), manifest),
        packageManager: items((at) => ({ name: "npm", version: `${at}` }), manifest),
        install: items((at) => `npm install ${at}`, manifest),
        scripts: items((at) => ({ name: `s${at}`, command: "x".repeat(100) }), manifest),
        environment: items((at) => ({ name: `V${at}`, hasExample: at % 2 === 0 }), manifest),
        docker: items((at) => ({ kind: "service" as const, name: `s${at}` }), manifest),
        tests: items((at) => ({ framework: `f${at}`, script: null }), manifest),
        structure: items((at) => ({ path: `d${at}`, fileCount: at }), manifest),
      },
      { endpoints: many.map((at) => endpoint("GET", `/${at % 7}`, `${at}.ts`)) },
    );
    const started = performance.now();
    const markdown = renderReadme(buildReadme(model, "complete").sections);
    expect(performance.now() - started).toBeLessThan(ONE_SECOND);
    expect(markdown.length).toBeLessThan(200_000);
  });
});
