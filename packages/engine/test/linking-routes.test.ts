// Lo que el enlazador de rutas pide al resto, con extracciones hechas a mano.
import { describe, expect, it } from "vitest";
import { type FileExtraction, languageAdapters } from "../src";
import { Names } from "../src/linking/names";
import type { References } from "../src/linking/references";
import { Routes } from "../src/linking/routes";
import { Steps } from "../src/linking/steps";
import { Tables } from "../src/linking/tables";
import { extract } from "./adapter-helpers";

const span = {
  startLine: 1,
  startColumn: 0,
  endLine: 1,
  endColumn: 1,
  startOffset: 0,
  endOffset: 1,
};

/** Como C#: monta por un nombre que ni importa ni declara. */
async function withoutImports(): Promise<FileExtraction[]> {
  const app = await extract("", "a.ts");
  const users = await extract("export function MapUsers() {}", "u.ts");
  app.routers = [{ name: "app", framework: "express", isRoot: true }];
  app.mounts = [
    {
      router: "app",
      child: { kind: "name", name: "MapUsers" },
      prefix: "/api",
      prefixFrom: null,
      isExact: true,
      passes: false,
      span,
    },
  ];
  users.routers = [{ name: "MapUsers", framework: "express", isRoot: false }];
  users.endpoints = [
    {
      method: "GET",
      path: "/x",
      rawPath: "/x",
      framework: "express",
      router: "MapUsers",
      handler: null,
      handlerId: null,
      confidence: "exact",
      at: { path: "u.ts", span },
    },
  ];
  return [app, users];
}

describe("un hijo que no está en los imports ni es del archivo", () => {
  it("se le pregunta a quien resuelve las llamadas antes de darlo por propio", async () => {
    const extractions = await withoutImports();
    const steps = new Steps();
    const tables = new Tables(extractions, languageAdapters, ["a.ts", "u.ts"], new Map(), steps);
    const target = extractions[1]?.symbols[0]?.id ?? null;
    // Lo que hará quien sepa de `using`: hoy no se busca un nombre en otro archivo sin importarlo.
    const references = {
      call: () => target && { confidence: "exact", targets: [{ kind: "symbol", id: target }] },
    } as unknown as References;
    const routes = new Routes(tables, new Names(tables, steps), references, steps);
    expect(routes.link().map(({ path, confidence }) => `${path} ${confidence}`)).toEqual([
      "/api/x exact",
    ]);
  });
});
