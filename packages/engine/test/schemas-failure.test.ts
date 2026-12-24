// Si el lector de esquemas falla, o se acaba el tiempo, el análisis sigue (R12 de la 2.6).
import { describe, expect, it, vi } from "vitest";
import { analyzeProject } from "../src";
import { readSchemas } from "../src/analysis/schemas/read";
import { analyze, open, projectOf, request } from "./analyze-helpers";

const broken = vi.hoisted(() => ({ on: false }));

vi.mock("../src/analysis/schemas/sql", async (original) => {
  const real = await original<typeof import("../src/analysis/schemas/sql")>();
  return {
    readSql: (...args: Parameters<typeof real.readSql>) => {
      if (broken.on) throw new Error("se ha roto con Zq9Sentinel");
      return real.readSql(...args);
    },
  };
});

const FILES = {
  "a.ts": "export const a = 1;\n",
  "db/s.sql": "CREATE TABLE a (id int);",
  "prisma/schema.prisma": "model B {\n id Int @id\n}\n",
};

const statusOf = (files: { path: string; status: unknown }[], path: string) =>
  files.find((file) => file.path === path)?.status;

describe("un fallo del lector", () => {
  it("da su aviso, sin el mensaje, y lo demás se lee", async () => {
    broken.on = true;
    const { model } = await analyze(FILES);
    broken.on = false;

    expect(model.entities.map(({ name }) => name)).toEqual(["B"]);
    expect(model.diagnostics).toEqual([
      {
        severity: "warning",
        code: "adapter-failure",
        params: { path: "db/s.sql" },
        at: { path: "db/s.sql", span: null },
      },
    ]);
    expect(statusOf(model.files, "db/s.sql")).toEqual({
      kind: "failed",
      reason: "adapter-failure",
    });
    expect(JSON.stringify(model)).not.toContain("se ha roto");
  });
});

describe("tiempo total y cancelación", () => {
  const many = {
    "a.ts": "export const a = 1;\n",
    ...Object.fromEntries(
      Array.from({ length: 5 }, (_, i) => [`db/${i}.sql`, `CREATE TABLE t${i} (id int);`]),
    ),
  };

  it("el lector deja de leer en cuanto se le dice", () => {
    let looks = 0;
    const found = readSchemas(
      Object.entries(many).filter(([path]) => path.endsWith(".sql")),
      [],
      () => {
        looks += 1;
        return looks > 2;
      },
    );

    expect(found.entities.map(({ name }) => name)).toEqual(["t0", "t1"]);
    expect([...found.unread]).toEqual(["db/2.sql", "db/3.sql", "db/4.sql"]);
  });

  it("sin tiempo, los que faltan se saltan y se dice una vez", async () => {
    // El reloj avanza en cada mirada: se acaba leyendo esquemas.
    let looks = 0;
    const clock = () => {
      looks += 1;
      return looks;
    };
    const input = await open(many);
    const all = projectOf(await analyzeProject(request(input, { now: clock })));
    const total = looks;
    looks = 0;
    const { model } = projectOf(
      await analyzeProject(request(input, { now: clock, limits: { totalTimeMs: total - 2 } })),
    );

    expect(all.model.entities).toHaveLength(5);
    expect(model.entities.length).toBeLessThan(5);
    expect(model.entities.length).toBeGreaterThan(0);
    const skipped = model.files.filter(({ status }) => status.kind === "skipped");
    expect(skipped.map(({ status }) => status)).toContainEqual({
      kind: "skipped",
      reason: "limit",
    });
    expect(skipped).toHaveLength(5 - model.entities.length);
    expect(model.diagnostics).toEqual([
      { severity: "warning", code: "limit-reached", params: { limit: "total-time" }, at: null },
    ]);
  });

  it("cancelado mientras lee los esquemas, acaba cancelado sin leer el resto", async () => {
    let looks = 0;
    const signal = {
      get aborted() {
        return looks > 0;
      },
    };
    const input = await open(many);
    const result = await analyzeProject(
      request(input, {
        signal,
        onProgress: ({ phase }) => {
          if (phase === "generate") looks += 1;
        },
      }),
    );

    expect(result).toEqual({ status: "cancelled" });
  });
});
