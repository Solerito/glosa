// Fallos del README al unirlo con uno escrito a mano. Los casos de CommonMark se han contrastado
// con markdown-it fuera del repositorio.
import { describe, expect, it } from "vitest";
import { buildReadme, mergeReadme, renderMerge } from "../src";
import { found, list, modelOf, sectionOf } from "./readme-helpers";

const model = modelOf({
  name: found("Proyecto", "package.json"),
  description: found("Desc", "package.json"),
  license: found("MIT", "package.json"),
  requirements: list([{ name: "node", range: ">=20" }, "package.json"]),
  install: list(["pnpm install", "package.json"]),
});
const sections = buildReadme(model, "complete").sections.filter(({ included }) => included);
const merge = (source: string) => renderMerge(mergeReadme(source, sections));
const added = (source: string) =>
  mergeReadme(source, sections).flatMap((entry) =>
    !entry.existing && entry.choice === "generated" ? [entry.generated?.id] : [],
  );

describe("R21 y R24: una valla bajo una lista numerada", () => {
  // `1. ` abre el contenido en la columna 3: con dos espacios, la valla ya no es de la lista.
  it("R21: un `# comentario` dentro del bloque no parte el bloque", () => {
    const block = "  ```bash\n# comentario\n  npm i\n  ```\n";
    expect(merge(`# P\n\n1. Instala:\n${block}`)).toContain(block);
  });

  it("R24: sin cerrar, lo añadido va antes y no dentro", () => {
    const out = merge("# P\n\n1. Instala:\n  ~~~\n");
    expect(out.indexOf("## Licencia")).toBeGreaterThanOrEqual(0);
    expect(out.indexOf("## Licencia")).toBeLessThan(out.indexOf("~~~"));
  });
});

describe("un comentario con una línea en blanco dentro de un bloque de HTML", () => {
  const html = '<div align="center">\n<!--\n\nlogo\n-->\n';

  it("R22: el título que va detrás se reconoce y no se repite", () => {
    expect(added(`# P\n\n${html}## Instalación\n\nx\n`)).not.toContain("install");
  });

  it("R24: una valla sin cerrar que va detrás no se traga lo añadido", () => {
    const out = merge(`# P\n\n${html}~~~\n`);
    expect(out.indexOf("## Licencia")).toBeGreaterThanOrEqual(0);
    expect(out.indexOf("## Licencia")).toBeLessThan(out.indexOf("~~~"));
  });
});

describe("R19: un título sangrado detrás de una lista añadida", () => {
  // La lista de «Requisitos» se traga `  ## Licencia` como parte de su último elemento.
  it("unir lo unido no añade nada", () => {
    const listed = sections.filter(({ id }) => id !== "install");
    const join = (source: string) => renderMerge(mergeReadme(source, listed));
    const once = join("# P\n\nhola\n\n  ## Licencia\n\nMIT\n");
    expect(join(once)).toBe(once);
  });
});

describe("R22: sin mirar emojis ni numeración", () => {
  it.each(["🚀 1. Instalación", "**1. Instalación**"])("%s es la instalación", (title) => {
    expect(added(`# P\n\n## ${title}\n\nx\n`)).not.toContain("install");
  });
});

describe("textos", () => {
  it("«y» pasa a «e» delante de una carpeta que empieza por «i»", () => {
    // El aviso que nombraba las dos en «Uso» se quitó: ahora las nombra el de «Instalación».
    const folders = modelOf({
      install: list(["uv sync", "otra/uv.lock"]),
      scripts: list([{ name: "dev", command: "x" }, ["api/package.json", "infra/package.json"]]),
    });
    expect(sectionOf(folders, "install").markdown).toContain("`api` e `infra`");
  });
});

describe("R5: falta el gestor de un `package.json` y hay otro comando de instalación encima", () => {
  // Un Django o un .NET con la web en una subcarpeta sin archivo de bloqueo.
  it("alguna sección deja pendiente cómo se instala `web`", () => {
    const mixed = modelOf({
      install: list(["pip install -r requirements.txt", "requirements.txt"]),
      scripts: list([{ name: "dev", command: "vite" }, "web/package.json"]),
    });
    const pending = buildReadme(mixed, "complete").sections.flatMap((section) =>
      section.included ? section.pending : [],
    );
    expect(pending.filter((text) => /\bweb\b/.test(text))).not.toEqual([]);
  });
});
