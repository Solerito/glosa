import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { findViolations } from "./architecture";

const SOURCE_DIR = fileURLToPath(new URL("../src", import.meta.url));

function sourceFiles(): string[] {
  return readdirSync(SOURCE_DIR, { recursive: true, encoding: "utf8" }).filter((file) =>
    /\.[cm]?[jt]sx?$/.test(file),
  );
}

const names = (source: string) => findViolations(source).map((violation) => violation.name);

describe("arquitectura del motor", () => {
  it("src no importa React, Next ni Node, y no usa red ni DOM", () => {
    const files = sourceFiles();
    expect(files.length).toBeGreaterThan(0);

    const found = files.flatMap((file) =>
      findViolations(readFileSync(path.join(SOURCE_DIR, file), "utf8")).map(
        (violation) => `${file}:${violation.line} ${violation.kind} ${violation.name}`,
      ),
    );
    expect(found).toEqual([]);
  });
});

describe("findViolations", () => {
  it.each([
    ['import "react";', "react"],
    ['import React from "react";', "react"],
    ["import { useState } from 'react';", "react"],
    ['import type { FC } from "react";', "react"],
    ['import {\n  createRoot,\n} from "react-dom/client";', "react-dom/client"],
    ['export * from "next";', "next"],
    ['export { headers } from "next/headers";', "next/headers"],
    ['const page = await import("next/link");', "next/link"],
    ["const page = await import(`react`);", "react"],
    ['const React = require("react");', "react"],
    ['import React = require("react");', "react"],
    ['type Node = import("react").ReactNode;', "react"],
    ['import { readFile } from "node:fs/promises";', "node:fs/promises"],
    ['import path from "path";', "path"],
    ['import fs from /* motivo */ "fs";', "fs"],
  ])("detecta el módulo de %j", (source, specifier) => {
    expect(findViolations(source)).toEqual([
      { kind: "import", name: specifier, line: expect.any(Number) },
    ]);
  });

  it.each([
    ['await fetch("/api");', "fetch"],
    ["const send = fetch;", "fetch"],
    ["await globalThis.fetch(url);", "fetch"],
    ["await globalThis?.fetch(url);", "fetch"],
    ['await globalThis["fetch"](url);', "fetch"],
    ["self.fetch(url);", "fetch"],
    ["new XMLHttpRequest();", "XMLHttpRequest"],
    ["new WebSocket(url);", "WebSocket"],
    ["new EventSource(url);", "EventSource"],
    ["const agent = navigator.userAgent;", "navigator"],
    ['localStorage.setItem("a", "b");', "localStorage"],
    ["globalThis.sessionStorage.clear();", "sessionStorage"],
    ["document.title = name;", "document"],
    ["const all = [...document.body.children];", "document"],
    ['if (typeof window === "undefined") return;', "window"],
    // biome-ignore lint/suspicious/noTemplateCurlyInString: es código de ejemplo
    ["const text = `total: ${await fetch(url)}`;", "fetch"],
    ["const value = ok ? fetch : other;", "fetch"],
    ["const half = total / 2; fetch(url); const other = a / b;", "fetch"],
    ["const quote = /[\"']/; fetch(url);", "fetch"],
  ])("detecta el uso de %j", (source, name) => {
    expect(names(source)).toEqual([name]);
  });

  it.each([
    "// fetch(url) y window\n/* import 'react' */\nexport {};",
    "const help = \"usa fetch() o import 'react'\";",
    // biome-ignore lint/suspicious/noTemplateCurlyInString: es código de ejemplo
    'const code = `require("react"); ${name} document.body`;',
    "const pattern = /fetch\\(|window/g;",
    "prefetch(); nextToken(); const documentation = windowSize + fetchCount;",
    "cache.fetch(key); parser.document; node?.window; this.#fetch();",
    "const node = { document: 1, window: 2 };",
    "interface Options { readonly fetch?: boolean; window: number }",
    'import { parse } from "./react";',
    'import next from "next-token";',
    'const list = Array.from("react");',
  ])("no da falsos positivos con %j", (source) => {
    expect(findViolations(source)).toEqual([]);
  });

  it("señala las directivas de referencia con su línea", () => {
    const source = '// nota\n/// <reference types="node" />';
    expect(findViolations(source)).toEqual([
      { kind: "reference", name: '<reference types="node" />', line: 2 },
    ]);
  });

  it.each([
    '// No pongas /// <reference types="node" /> aquí.',
    '/* /// <reference lib="dom" /> */',
    "/// Comentario sobre la referencia del modelo.",
    "const help = '/// <reference lib=\"dom\" />';",
  ])("no toma %j por una directiva", (source) => {
    expect(findViolations(source)).toEqual([]);
  });

  it("indica la línea, también después de comentarios y textos de varias líneas", () => {
    const source = "/*\n * nota\n */\nconst a = `uno\ndos`;\nfetch(a);";
    expect(findViolations(source)).toEqual([{ kind: "global", name: "fetch", line: 6 }]);
  });
});
