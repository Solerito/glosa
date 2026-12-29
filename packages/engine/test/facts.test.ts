// Los datos sueltos del proyecto y las reglas generales de la 2.1: R2 a R5 y R10 a R12.
import { describe, expect, it } from "vitest";
import { analyzeProject } from "../src";
import { analyze, open, projectOf, request } from "./analyze-helpers";
import { CODE, cited, factsOf, listed, single, values } from "./facts-helpers";

const json = (value: unknown) => JSON.stringify(value, null, 2);

const MIT = `MIT License

Copyright (c) 2026 Alguien

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction.

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND.
`;

const gnu = (title: string, version: string) =>
  `                    ${title}\n                       Version ${version}\n\n Copyright (C) Free Software Foundation, Inc.\n\nThe GNU General Public License is a free license. See the GNU Affero General Public License.\n`;

describe("R10: nombre y descripción", () => {
  it("de package.json, citando la línea", async () => {
    const files = { "package.json": json({ name: "taller", description: "Agenda del taller" }) };
    const project = await analyze({ ...CODE, ...files });
    const { name, description } = project.model.facts;
    expect(single(name)).toEqual(["taller", "package.json:2"]);
    expect(single(description)).toEqual(["Agenda del taller", "package.json:3"]);
    if (name.status !== "found") throw new Error(name.status);
    expect(cited(project, name.sources[0] as never)).toBe('"name": "taller"');
  });

  it.each([
    ["[project]", '[project]\nname = "api"\ndescription = "La API"\n'],
    ["[tool.poetry]", '[tool.poetry]\nname = "api"\ndescription = "La API"\n'],
  ])("de pyproject.toml con %s", async (_, toml) => {
    const { facts } = await factsOf({ "pyproject.toml": toml });
    expect(single(facts.name)).toEqual(["api", "pyproject.toml:2"]);
    expect(single(facts.description)).toEqual(["La API", "pyproject.toml:3"]);
  });

  it("del .csproj: AssemblyName y Description", async () => {
    const csproj = `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <AssemblyName>Taller.Worker</AssemblyName>
    <Description>Envía avisos &amp; recordatorios</Description>
  </PropertyGroup>
</Project>
`;
    const { facts } = await factsOf({ "Worker.csproj": csproj });
    expect(single(facts.name)).toEqual(["Taller.Worker", "Worker.csproj:3"]);
    expect(single(facts.description)).toEqual(["Envía avisos & recordatorios", "Worker.csproj:4"]);
  });

  it.each([
    ["sin AssemblyName", ""],
    ["con $(…)", "<AssemblyName>$(Company).App</AssemblyName>"],
  ])("el nombre del .csproj es el del archivo %s", async (_, property) => {
    const csproj = `<Project><PropertyGroup>${property}</PropertyGroup></Project>`;
    const { facts } = await factsOf({ "Taller.Api.csproj": csproj });
    expect(single(facts.name)).toEqual(["Taller.Api", "Taller.Api.csproj"]);
  });

  it("R4: dos nombres distintos en la raíz salen los dos", async () => {
    const { facts } = await factsOf({
      "package.json": json({ name: "web" }),
      "pyproject.toml": '[project]\nname = "api"\n',
    });
    expect(single(facts.name)).toEqual({
      conflict: [
        ["web", "package.json:2"],
        ["api", "pyproject.toml:2"],
      ],
    });
  });

  it("el mismo nombre dos veces no es un conflicto", async () => {
    const { facts } = await factsOf({
      "package.json": json({ name: "app" }),
      "pyproject.toml": '[project]\nname = "app"\n',
    });
    expect(single(facts.name)).toEqual(["app", "package.json:2", "pyproject.toml:2"]);
  });
});

describe("datos sueltos: solo de la raíz", () => {
  it("sin manifiesto en la raíz y con uno solo en el proyecto, vale ese", async () => {
    const { facts } = await factsOf({ "web/package.json": json({ name: "web" }) });
    expect(single(facts.name)).toEqual(["web", "web/package.json:2"]);
  });

  it("con varios y ninguno en la raíz, quedan missing", async () => {
    const { facts } = await factsOf({
      "web/package.json": json({ name: "web" }),
      "api/pyproject.toml": '[project]\nname = "api"\n',
    });
    expect(single(facts.name)).toEqual({
      missing: ["package.json", "pyproject.toml", "*.csproj"],
    });
  });

  it("con manifiesto en la raíz, los de dentro no cuentan", async () => {
    const { facts } = await factsOf({
      "package.json": json({ private: true }),
      "web/package.json": json({ name: "web", license: "MIT" }),
    });
    expect(single(facts.name)).toEqual({ missing: ["package.json"] });
    expect(single(facts.license)).toEqual({ missing: ["package.json"] });
  });

  it("R3: sin nada, missing con los nombres que se buscaban", async () => {
    const { facts } = await factsOf({});
    expect(single(facts.name)).toEqual({
      missing: ["package.json", "pyproject.toml", "*.csproj"],
    });
    expect(single(facts.existingReadme)).toEqual({ missing: ["README.md"] });
    expect(single(facts.license)).toEqual({
      missing: ["package.json", "pyproject.toml", "*.csproj", "LICENSE*"],
    });
    expect(facts.scripts).toEqual({ status: "missing", lookedIn: ["package.json"], sought: true });
  });

  it("R3: missing dice en qué archivos se ha mirado", async () => {
    const { facts } = await factsOf({ "package.json": json({ name: "x" }) });
    expect(single(facts.description)).toEqual({ missing: ["package.json"] });
    expect(facts.scripts).toEqual({ status: "missing", lookedIn: ["package.json"] });
  });
});

describe("R11: licencia", () => {
  const license = async (files: Record<string, string>) =>
    single((await factsOf(files)).facts.license);

  it("del manifiesto y del texto, sin conflicto", async () => {
    expect(await license({ "package.json": json({ license: "MIT" }), LICENSE: MIT })).toEqual([
      "MIT",
      "package.json:2",
      "LICENSE:1",
    ]);
  });

  const APACHE = `\n                                 Apache License\n                           Version 2.0, January 2004\n                        http://www.apache.org/licenses/\n\nTERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION\n`;
  const BSD = (third: string) =>
    `Copyright (c) 2026, Alguien\n\nRedistribution and use in source and binary forms, with or without\nmodification, are permitted provided that the following conditions are met:\n\n1. Redistributions of source code must retain the above copyright notice.\n2. Redistributions in binary form must reproduce the above copyright notice.\n${third}`;
  const ISC = `ISC License\n\nPermission to use, copy, modify, and/or distribute this software for any\npurpose with or without fee is hereby granted, provided that the above\ncopyright notice and this permission notice appear in all copies.\n`;

  it.each([
    ["MIT", MIT],
    ["Apache-2.0", APACHE],
    ["BSD-2-Clause", BSD("")],
    ["BSD-3-Clause", BSD("3. Neither the name of the copyright holder nor the names...\n")],
    ["ISC", ISC],
    [
      "MPL-2.0",
      'Mozilla Public License Version 2.0\n==================================\n\n"Contributor Version" means the Covered Software.\n',
    ],
    ["GPL-2.0", gnu("GNU GENERAL PUBLIC LICENSE", "2, June 1991")],
    ["GPL-3.0", gnu("GNU GENERAL PUBLIC LICENSE", "3, 29 June 2007")],
    ["LGPL-2.1", gnu("GNU LESSER GENERAL PUBLIC LICENSE", "2.1, February 1999")],
    ["LGPL-3.0", gnu("GNU LESSER GENERAL PUBLIC LICENSE", "3, 29 June 2007")],
    ["AGPL-3.0", gnu("GNU AFFERO GENERAL PUBLIC LICENSE", "3, 19 November 2007")],
    [
      "Unlicense",
      "This is free and unencumbered software released into the public domain.\n\nAnyone is free to copy, modify, publish, use, compile, sell, or distribute this software.\n",
    ],
  ])("reconoce %s por su texto", async (id, text) => {
    expect(await license({ LICENSE: text })).toEqual([id, expect.stringContaining("LICENSE")]);
  });

  it.each(["LICENSE.md", "license.txt", "LICENSE-MIT"])("lee %s", async (name) => {
    expect(await license({ [name]: MIT })).toEqual(["MIT", `${name}:1`]);
  });

  it("que no se reconozca no da dato", async () => {
    expect(await license({ LICENSE: "Todos los derechos reservados.\n" })).toEqual({
      missing: ["LICENSE"],
    });
  });

  it("AGPL-3.0-only en el manifiesto y la AGPL 3 en el archivo: manda el manifiesto", async () => {
    const files = {
      "package.json": json({ license: "AGPL-3.0-only" }),
      LICENSE: gnu("GNU AFFERO GENERAL PUBLIC LICENSE", "3, 19 November 2007"),
    };
    expect(await license(files)).toEqual(["AGPL-3.0-only", "package.json:2", "LICENSE:1"]);
  });

  it("R4: dos licencias distintas salen las dos", async () => {
    const files = { "package.json": json({ license: "Apache-2.0" }), LICENSE: MIT };
    expect(await license(files)).toEqual({
      conflict: [
        ["Apache-2.0", "package.json:2"],
        ["MIT", "LICENSE:1"],
      ],
    });
  });

  it.each([
    ["pyproject con texto", { "pyproject.toml": '[project]\nlicense = "MIT"\n' }],
    ["pyproject con tabla", { "pyproject.toml": '[project]\nlicense = {text = "MIT"}\n' }],
    ["poetry", { "pyproject.toml": '[tool.poetry]\nlicense = "MIT"\n' }],
    [
      "csproj",
      {
        "A.csproj":
          "<Project><PropertyGroup>\n<PackageLicenseExpression>MIT</PackageLicenseExpression></PropertyGroup></Project>",
      },
    ],
  ])("del manifiesto: %s", async (_, files) => {
    expect(await license(files)).toEqual(["MIT", expect.any(String)]);
  });

  it.each(["UNLICENSED", "SEE LICENSE IN LICENSE", "Proprietary", 7, { type: "MIT" }])(
    "%j no es un identificador SPDX",
    async (value) => {
      expect(await license({ "package.json": json({ license: value }) })).toEqual({
        missing: ["package.json"],
      });
    },
  );

  it("el LICENSE de una carpeta no cuenta", async () => {
    expect(await license({ "web/LICENSE": MIT })).toMatchObject({ missing: expect.any(Array) });
  });
});

describe("R12: README", () => {
  it.each(["README.md", "readme.md", "Readme.MD"])("el %s de la raíz", async (name) => {
    const { facts } = await factsOf({ [name]: "# Hola\n", "docs/README.md": "# Otro\n" });
    expect(single(facts.existingReadme)).toEqual([name, name]);
  });
});

describe("R5: lo que no cuenta", () => {
  it.each([
    "fixtures",
    "__fixtures__",
    "testdata",
    "example",
    "Examples",
    "sample",
    "samples",
    "template",
    "templates",
    "test",
    "tests",
  ])("nada de lo que está en %s", async (folder) => {
    const { facts } = await factsOf({
      [`${folder}/package.json`]: json({ name: "x", scripts: { dev: "vite" } }),
      [`x/${folder}/.env.example`]: "PORT=\n",
    });
    expect(facts.name.status).toBe("missing");
    expect(facts.scripts.status).toBe("missing");
    expect(facts.environment.status).toBe("missing");
  });

  it("ni lo ignorado, ni lo excluido a mano", async () => {
    const files = {
      ...CODE,
      ".gitignore": "old/\n",
      "old/package.json": json({ scripts: { old: "x" } }),
      "old/yarn.lock": "",
      "web/package.json": json({ scripts: { web: "x" } }),
      "web/pnpm-lock.yaml": "",
      "api/package.json": json({ scripts: { api: "x" } }),
    };
    const input = await open(files);
    const overrides = [
      { path: "web/package.json", include: false },
      { path: "web/pnpm-lock.yaml", include: false },
    ];
    const { facts } = projectOf(await analyzeProject(request(input, { overrides }))).model;
    expect(values(facts.scripts).map((script) => script.name)).toEqual(["api"]);
    expect(facts.packageManager.status).toBe("missing");
  });

  it("un archivo de bloqueo saltado como generado sí cuenta", async () => {
    const { facts, files } = await factsOf({ "yarn.lock": "# lock\n" });
    expect(files.find((file) => file.path === "yarn.lock")?.status).toEqual({
      kind: "skipped",
      reason: "generated",
    });
    expect(listed(facts.packageManager)).toEqual([[{ name: "yarn", version: null }, "yarn.lock"]]);
  });
});
