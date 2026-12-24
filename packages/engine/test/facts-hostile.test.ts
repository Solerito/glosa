// Manifiestos rotos y hostiles: R7, R22 y R23 de la 2.1.
import { describe, expect, it } from "vitest";
import { structureFact } from "../src/analysis/facts/structure";
import type { FileRecord } from "../src/model/project";
import { analyze } from "./analyze-helpers";
import { CODE, diagnosticsOf, factsOf, listed, lookedIn, single, values } from "./facts-helpers";

const json = (value: unknown) => JSON.stringify(value);
const invalid = (path: string) => ({
  severity: "warning",
  code: "manifest-invalid",
  params: { path },
  at: { path, span: null },
});

const SIZE = 256 * 1024;
const fill = (unit: string, size = SIZE) => unit.repeat(Math.floor(size / unit.length));

describe("R7: un manifiesto roto", () => {
  it.each([
    ["package.json", '{"name": "SENTINELA",'],
    ["pyproject.toml", '[project\nname = "SENTINELA"'],
    ["compose.yaml", "services: {db: [SENTINELA"],
    ["A.csproj", "<Project><PropertyGroup>SENTINELA</Project>"],
    ["B.csproj", "<Project><!-- SENTINELA"],
  ])("%s avisa sin citar nada y los demás siguen", async (path, text) => {
    const model = await factsOf({ [path]: text, "web/package.json": '{"scripts":{"a":"b"}}' });
    expect(diagnosticsOf(model, "manifest-invalid")).toEqual([invalid(path)]);
    expect(values(model.facts.scripts)).toEqual([{ name: "a", command: "b" }]);
    expect(JSON.stringify([model.facts, model.diagnostics])).not.toContain("SENTINELA");
  });

  it.each([
    "",
    "  \n",
    "{}",
    "[]",
    "null",
    '"x"',
    '{"name":1,"scripts":[],"engines":"x","dependencies":null,"license":{},"packageManager":2}',
    '{"__proto__":{"name":"x","scripts":{"a":"b"}},"constructor":{"name":"y"}}',
    '{"scripts":{"a":null},"dependencies":{"react":{}}}',
  ])("package.json %j no rompe nada", async (text) => {
    const model = await factsOf({ "package.json": text });
    expect(model.facts.name.status).toBe("missing");
    expect(model.facts.scripts.status).toBe("missing");
    expect(diagnosticsOf(model, "manifest-invalid")).toEqual([]);
  });

  it("con BOM y CRLF se leen y las líneas son correctas", async () => {
    const model = await factsOf({
      "package.json": '﻿{\r\n  "name": "x",\r\n  "scripts": {\r\n    "a": "b"\r\n  }\r\n}',
      "pyproject.toml": '﻿[project]\r\nrequires-python = ">=3"\r\n',
      // biome-ignore lint/suspicious/noTemplateCurlyInString: es la sintaxis de Compose
      "compose.yaml": "﻿services:\r\n  db:\r\n    image: ${IMG}\r\n",
      ".env.example": "﻿A=1\r\nB=2\r\n",
    });
    expect(single(model.facts.name)).toEqual(["x", "package.json:2"]);
    expect(listed(model.facts.scripts)).toEqual([[{ name: "a", command: "b" }, "package.json:4"]]);
    expect(listed(model.facts.requirements)).toEqual([
      [{ name: "python", range: ">=3" }, "pyproject.toml:2"],
    ]);
    expect(listed(model.facts.environment)).toEqual([
      [{ name: "A", hasExample: true }, ".env.example:1"],
      [{ name: "B", hasExample: true }, ".env.example:2"],
      [{ name: "IMG", hasExample: false }, "compose.yaml:3"],
    ]);
    const script = model.facts.scripts;
    if (script.status !== "found") throw new Error("sin scripts");
    expect(script.items[0]?.sources[0]?.span).toMatchObject({ startColumn: 4, endColumn: 12 });
  });

  it("requirements.txt en UTF-16", async () => {
    const text = "﻿# x\r\nflask==3\r\n";
    const bytes = new Uint8Array(text.length * 2);
    for (let i = 0; i < text.length; i += 1) {
      bytes[i * 2] = text.charCodeAt(i) & 0xff;
      bytes[i * 2 + 1] = text.charCodeAt(i) >> 8;
    }
    const { facts } = await factsOf({ "requirements.txt": bytes });
    expect(listed(facts.stack)).toContainEqual([
      { name: "Flask", version: "==3", kind: "framework" },
      "requirements.txt:2",
    ]);
  });

  it("un manifiesto binario avisa", async () => {
    const model = await factsOf({ "package.json": new Uint8Array([123, 0, 125]) });
    expect(diagnosticsOf(model, "manifest-invalid")).toEqual([invalid("package.json")]);
  });

  it("un csproj con DOCTYPE y entidades no las expande", async () => {
    const csproj = `<?xml version="1.0"?>
<!DOCTYPE Project [ <!ENTITY a "EXPANDIDA"> <!ENTITY b "&a;&a;&a;"> ]>
<Project><PropertyGroup>
  <Description>&b;</Description>
  <AssemblyName><![CDATA[Real]]></AssemblyName>
</PropertyGroup></Project>`;
    const model = await factsOf({ "A.csproj": csproj });
    expect(model.facts.description.status).toBe("missing");
    expect(single(model.facts.name)).toEqual(["Real", "A.csproj:5"]);
    expect(JSON.stringify(model.facts)).not.toContain("EXPANDIDA");
  });

  const bomb = [
    "a: &a [x,x,x,x,x,x,x,x,x]",
    ...[..."bcdefghij"].map((name, i) => {
      const previous = "abcdefghij".charAt(i);
      return `${name}: &${name} [${Array(9).fill(`*${previous}`).join(",")}]`;
    }),
    "services: {db: {}}",
  ].join("\n");

  it.each([
    ["alias que se multiplican", bomb],
    ["un alias dentro de su ancla", "services: &a {db: *a}"],
    ["miles de niveles", `services: ${"[".repeat(5000)}${"]".repeat(5000)}`],
  ])("un YAML con %s avisa y no da datos", async (_, text) => {
    const model = await factsOf({ "compose.yaml": text });
    expect(diagnosticsOf(model, "manifest-invalid")).toEqual([invalid("compose.yaml")]);
    expect(model.facts.docker.status).toBe("missing");
    expect(lookedIn(model.facts.docker)).toEqual(["compose.yaml"]);
  });

  it("un Compose con anclas normales se lee", async () => {
    const compose = `x-env: &env
  A: \${SHARED}
x-base: &base
  restart: always
services: &all
  api:
    <<: *base
    environment: *env
  worker:
    <<: *base
    environment: *env
`;
    const model = await factsOf({ "compose.yaml": compose });
    expect(values(model.facts.docker).map((service) => service.name)).toEqual(["api", "worker"]);
    expect(values(model.facts.environment).map((variable) => variable.name)).toEqual(["SHARED"]);
  });

  it("los demás avisos no cambian el estado de los archivos de código", async () => {
    const model = await factsOf({ "package.json": "{", "A.csproj": fill(" ", SIZE + 1) });
    expect(model.files.find((file) => file.path === "src/a.ts")?.status).toEqual({
      kind: "analyzed",
    });
  });
});

describe("R22: topes", () => {
  const limit = {
    severity: "warning",
    code: "limit-reached",
    params: { limit: "manifests" },
    at: null,
  };
  const manifest = (name: string) => json({ scripts: { [name]: "x" } });

  it("como mucho 200 archivos, de menos a más hondos", async () => {
    const files: Record<string, string> = { "package.json": manifest("raiz") };
    for (let i = 0; i < 205; i += 1) {
      files[`a/b${i}/package.json`] = manifest(`hondo${i}`);
    }
    files["z/package.json"] = manifest("medio");
    const model = (await analyze({ ...CODE, ...files })).model;
    const names = values(model.facts.scripts).map((script) => script.name);
    expect(names).toHaveLength(200);
    expect(names.slice(0, 2)).toEqual(["raiz", "medio"]);
    expect(diagnosticsOf(model, "limit-reached")).toEqual([limit]);
  });

  it("y de 256 KB cada uno, con un solo aviso", async () => {
    const big = `{"scripts":{"a":"${"x".repeat(SIZE)}"}}`;
    const model = await factsOf({ "package.json": big, "b/package.json": big });
    expect(model.facts.scripts.status).toBe("missing");
    expect(diagnosticsOf(model, "limit-reached")).toEqual([limit]);
  });

  it("cada lista tiene tope: cientos de manifiestos no la hacen crecer sin fin", async () => {
    const files: Record<string, string> = {};
    for (let file = 0; file < 3; file += 1) {
      files[`p${file}/requirements.txt`] = Array.from(
        { length: 5000 },
        (_, i) => `flask==${file}.${i}`,
      ).join("\n");
    }
    const model = await factsOf(files);
    // Lo que cabe en el tope y TypeScript, que sale de los archivos y no cuenta.
    expect(values(model.facts.stack).length).toBeLessThanOrEqual(10_001);
    expect(values(model.facts.stack).length).toBeGreaterThan(9_000);
    expect(diagnosticsOf(model, "limit-reached")).toEqual([limit]);
  });

  it("justo 256 KB se lee", async () => {
    const start = '{"scripts":{"a":"b"}}';
    const model = await factsOf({ "package.json": start.padEnd(SIZE, " ") });
    expect(values(model.facts.scripts)).toHaveLength(1);
    expect(diagnosticsOf(model, "limit-reached")).toEqual([]);
  });
});

describe("R23: ninguno tarda más de 1 s", () => {
  const lines = (count: number, line: (i: number) => string) =>
    Array.from({ length: count }, (_, i) => line(i)).join("\n");

  const cases: [string, string, string][] = [
    ["json hondo", "package.json", fill("[")],
    [
      "json ancho",
      "package.json",
      `{"scripts":{${lines(9000, (i) => `"s${i}":"vitest",`)}"z":""}}`,
    ],
    ["json sin cerrar", "package.json", `{"a":"${fill("\\\\")}`],
    ["toml hondo", "pyproject.toml", `a=${fill("[")}`],
    ["toml claves con puntos", "pyproject.toml", `${"a.".repeat(100_000)}a=1`],
    ["toml cadenas", "pyproject.toml", `[project]\ndependencies=[${fill('"flask>=1",')}]`],
    ["toml tablas", "pyproject.toml", fill("[[a]]\n")],
    ["requirements largo", "requirements.txt", `a${fill(" ")}[`],
    ["requirements muchos", "requirements.txt", fill("flask\n")],
    ["requirements corchetes", "requirements.txt", `flask${fill("[")}`],
    ["csproj abierto", "A.csproj", fill("<a>")],
    ["csproj menores", "A.csproj", fill("<")],
    ["csproj comentarios", "A.csproj", `<Project>${fill("<!--")}`],
    ["csproj atributos", "A.csproj", `<Project><a ${fill('b="c" ')}/></Project>`],
    [
      "csproj referencias",
      "A.csproj",
      `<Project><ItemGroup>${fill('<PackageReference Include="xunit"/>')}</ItemGroup></Project>`,
    ],
    [
      "csproj entidades",
      "A.csproj",
      `<Project><PropertyGroup><Description>${fill("&")}</Description></PropertyGroup></Project>`,
    ],
    ["csproj doctype", "A.csproj", `<!DOCTYPE ${fill("[")}`],
    ["yaml corchetes", "compose.yaml", `a: ${fill("[")}`],
    ["yaml errores", "compose.yaml", fill("]\n")],
    ["yaml escapes", "compose.yaml", `a: "${fill("\\\n")}"`],
    ["yaml directivas", "compose.yaml", fill("%A\n")],
    ["yaml etiquetas", "compose.yaml", `a: ${fill("!a ")}`],
    ["yaml guiones", "compose.yaml", fill("- ")],
    ["yaml variables", "compose.yaml", `a: "${fill("${")}"`],
    ["yaml claves", "compose.yaml", lines(20_000, (i) => `k${i}: 1`)],
    ["yaml espacios", "compose.yaml", `a: "x${fill(" ")}y\n  z"`],
    ["env comillas", ".env.example", `A="${fill('" x ')}`],
    ["env espacios", ".env.example", `A=${fill(" ")}x`],
    ["env líneas", ".env.example", fill("A=1\n")],
    ["env abiertas", ".env.example", fill('A="\n')],
    ["env llaves", ".env.example", `A={\n${fill("{\n")}`],
    ["licencia", "LICENSE", fill("gnu general public license ")],
    ["licencia espacios", "LICENSE", `${fill(" \n")}x`],
  ];

  it.each(cases)("%s", async (_, path, text) => {
    const clipped = text.slice(0, SIZE);
    // La primera vez se calientan el analizador y la biblioteca.
    await factsOf({});
    const start = performance.now();
    await factsOf({ [path]: clipped });
    const spent = performance.now() - start;
    expect(spent).toBeLessThan(1000);
  });
});

describe("R23: claves largas y rutas hondas", () => {
  const spent = async (files: Record<string, string>) => {
    await factsOf({});
    const start = performance.now();
    const model = await factsOf(files);
    return { time: performance.now() - start, model };
  };
  const upTo = (head: string, line: (i: number) => string) => {
    const lines = [head];
    for (let i = 0, size = head.length; size < SIZE - 40; i += 1) {
      lines.push(line(i));
      size += (lines.at(-1) as string).length + 1;
    }
    return lines.join("\n").slice(0, SIZE);
  };

  it.each([
    [
      "una cabecera larguísima y muchas claves",
      upTo(`[${"a".repeat(128 * 1024)}]`, (i) => `k${i}=1`),
    ],
    [
      "una clave con partes larguísimas",
      upTo(`[${"b".repeat(20_000)}.${"c".repeat(20_000)}]`, (i) => `k${i}=1`),
    ],
    [
      "un grupo larguísimo con muchas dependencias",
      `[dependency-groups]\n"${"g".repeat(128 * 1024)}" = [${Array.from({ length: 8000 }, (_, i) => `"flask==${i}"`).join()}]`,
    ],
  ])("toml: %s", async (_, text) => {
    const { time, model } = await spent({ "pyproject.toml": text });
    expect(diagnosticsOf(model, "manifest-invalid")).toEqual([]);
    expect(time).toBeLessThan(1000);
  });

  it("muchos manifiestos con nombres larguísimos", async () => {
    const files: Record<string, string> = {};
    for (let file = 0; file < 100; file += 1) {
      const name = "n_".repeat(9000);
      files[`p${file}/.env.example`] = Array.from({ length: 12 }, (_, i) => `${name}${file}_${i}=1`)
        .join("\n")
        .slice(0, SIZE);
    }
    const { time, model } = await spent(files);
    expect(model.facts.environment.status).toBe("missing");
    expect(time).toBeLessThan(1000);
  });

  it.each([
    ["env: comillas sueltas", ".env.example", fill(`a "`)],
    ["env: BEGIN sin END", ".env.example", `A=${fill("-----BEGIN ")}`],
    ["env: cierres que no cierran", ".env.example", `A="x\n${fill('" y ')}`],
    ["env: documentos en línea", ".env.example", `A=${fill("<<a ")}`],
    ["env: comentarios con comillas", ".env.example", fill('# A="\n')],
    [
      "url: muchas direcciones",
      "package.json",
      JSON.stringify({ description: fill("://a:b", 7000) }),
    ],
    [
      "scripts: opciones",
      "package.json",
      JSON.stringify({ scripts: { a: fill("--token ", 7900) } }),
    ],
  ])("%s", async (_, path, text) => {
    const { time } = await spent({ [path]: text.slice(0, SIZE) });
    expect(time).toBeLessThan(1000);
  });
});

describe("R21 y R23: rutas muy hondas", () => {
  it("la estructura no crece al cuadrado con la profundidad", () => {
    const deep = "d/".repeat(3000);
    const files: FileRecord[] = Array.from({ length: 300 }, (_, i) => ({
      path: `top/${deep}f${i}`,
      size: 1,
      hash: null,
      role: "other",
      language: null,
      isTest: false,
      status: { kind: "analyzed" },
    }));
    const start = performance.now();
    const fact = structureFact(files, new Map([[`top/${deep.slice(0, -1)}`, "x"]]));
    expect(performance.now() - start).toBeLessThan(200);
    expect(fact.status === "found" ? fact.items.map(({ value }) => value.fileCount) : []).toEqual([
      300, 300,
    ]);
  });
});
