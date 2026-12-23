// R18 y R19: en el límite pasa; uno más, no. Los buffers grandes se comparten, no se copian.
import { crc32, deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { type OpenedInput, openInput } from "../src/input/open";
import type { BinarySource, ProjectInput } from "../src/model/input";
import { folderInput, LANGUAGES, MB, open, source, zipInput } from "./input-helpers";
import { buildZip } from "./zip-builder";

const fail = (code: string, params: Record<string, unknown>) => ({ ok: false, code, params });
const names = (count: number, extension = "ts") =>
  Array.from({ length: count }, (_, i) => `f${String(i).padStart(5, "0")}.${extension}`);
const emptyFiles = (paths: string[]) => {
  const empty = source("");
  return folderInput(Object.fromEntries(paths.map((path) => [path, empty])));
};

describe("R18: tamaño del zip", () => {
  const zipOf = (size: number) => {
    const real = buildZip([{ name: "a.ts" }]);
    const data = source(real, size);
    return { data, input: { kind: "zip", origin: { kind: "sample" }, data } as const };
  };

  it("lee uno de 50 MB justos y no lee el que pasa", async () => {
    const exact = zipOf(50 * MB);
    expect((await openInput(exact.input, LANGUAGES)).ok).toBe(true);

    const over = zipOf(50 * MB + 1);
    expect(await openInput(over.input, LANGUAGES)).toEqual(
      fail("input-too-large", { limit: 50 * MB }),
    );
    expect(over.data.reads).toBe(0);
  });

  it("no se fía del tamaño que dice", async () => {
    const buffer = new ArrayBuffer(50 * MB + 1);
    const data: BinarySource = { size: 10, arrayBuffer: async () => buffer };
    const input: ProjectInput = { kind: "zip", origin: { kind: "sample" }, data };
    expect(await openInput(input, LANGUAGES)).toMatchObject({ code: "input-too-large" });
  });
});

describe("R18: número de entradas", () => {
  it("admite 20.000 archivos en una carpeta y rechaza uno más sin leer nada", async () => {
    expect((await openInput(emptyFiles(names(20_000)), LANGUAGES)).ok).toBe(true);
    expect(await openInput(emptyFiles(names(20_001)), LANGUAGES)).toEqual(
      fail("too-many-entries", { limit: 20_000 }),
    );
  });

  it("rechaza un zip con 20.001 entradas", async () => {
    const input = zipInput(names(20_001).map((name) => ({ name, method: 0 })));
    expect(await openInput(input, LANGUAGES)).toEqual(fail("too-many-entries", { limit: 20_000 }));
  });
});

describe("R18: archivos incluidos", () => {
  const limitOf = (project: OpenedInput) =>
    project.inventory.diagnostics.filter((d) => d.code === "limit-reached");

  it("con 5.000 no dice nada", async () => {
    const project = await open(emptyFiles(names(5000)));
    expect(limitOf(project)).toEqual([]);
    expect(project.select([])).toMatchObject({ ok: true });
  });

  it("con 5.001 lo avisa y no deja seguir hasta excluir", async () => {
    const all = names(5001);
    const project = await open(emptyFiles(all));
    expect(project.inventory.files).toHaveLength(5001);
    expect(limitOf(project)).toEqual([
      {
        severity: "warning",
        code: "limit-reached",
        params: { limit: "included-files", max: 5000, count: 5001 },
        at: null,
      },
    ]);
    expect(project.select([])).toEqual(fail("too-many-files", { limit: 5000, count: 5001 }));

    const result = project.select([{ path: all[0] ?? "", include: false }]);
    expect(result.ok && result.inventory.diagnostics).toEqual([]);
  });
});

describe("R18: total descomprimido", () => {
  const ALL = names(302);
  const stopped = { kind: "stopped", code: "input-too-large" };

  /** 300 archivos de 1 MB justos; el 301 ya no cabe. */
  async function readUpToTheLimit(project: OpenedInput) {
    for (const name of ALL.slice(0, 300)) {
      // Son ceros: se cuentan, pero no hay que convertirlos en texto.
      expect((await project.read(name)).kind).toBe("skipped");
    }
    // Releer no cuenta dos veces.
    expect((await project.read(ALL[0] ?? "")).kind).toBe("skipped");
    expect(await project.read(ALL[300] ?? "")).toEqual(stopped);
    expect(await project.read(ALL[301] ?? "")).toEqual(stopped);
    expect(await project.read(ALL[0] ?? "")).toEqual(stopped);
  }

  it("en un zip corta al pasar de 300 MB de bytes reales", async () => {
    // Todas las entradas apuntan a los mismos datos, como en un zip con archivos solapados.
    const zeros = Buffer.alloc(MB);
    const shared = { compressed: deflateRawSync(zeros), crc: crc32(zeros), declaredSize: MB };
    const entries = ALL.map((name, i) => ({
      name,
      ...(i === 0 ? shared : { ...shared, compressed: new Uint8Array(0), localOffset: 0 }),
      declaredCompressedSize: shared.compressed.length,
    }));
    await readUpToTheLimit(await open(zipInput(entries)));
  }, 30_000);

  it("en una carpeta, lo mismo", async () => {
    const buffer = new ArrayBuffer(MB);
    const shared: BinarySource = { size: MB, arrayBuffer: async () => buffer };
    await readUpToTheLimit(
      await open(folderInput(Object.fromEntries(ALL.map((n) => [n, shared])))),
    );
  });
});

describe("R18: total comprimido, con entradas solapadas", () => {
  const stopped = { kind: "stopped", code: "input-too-large" };
  const ALL = names(60);

  /** Todas las entradas apuntan a los mismos datos comprimidos. */
  const overlapping = (spec: { compressed: Uint8Array; method: number; crc: number }) =>
    zipInput(
      ALL.map((name, i) => ({
        name,
        ...spec,
        declaredSize: MB,
        declaredCompressedSize: spec.compressed.length,
        ...(i === 0 ? {} : { compressed: new Uint8Array(0), localOffset: 0 }),
      })),
    );

  it("admite 50 MB justos y no un byte más", async () => {
    const data = Buffer.alloc(MB, 97);
    const project = await open(overlapping({ compressed: data, method: 0, crc: crc32(data) }));
    for (const name of ALL.slice(0, 50)) {
      expect((await project.read(name)).kind).toBe("text");
    }
    // Releer no cuenta dos veces.
    expect((await project.read(ALL[0] ?? "")).kind).toBe("text");
    expect(await project.read(ALL[50] ?? "")).toEqual(stopped);
    expect(await project.read(ALL[0] ?? "")).toEqual(stopped);
  });

  it("cuenta también las entradas que fallan", async () => {
    // Bloques sin comprimir: lo comprimido mide casi 1 MB. El CRC no cuadra.
    const compressed = deflateRawSync(Buffer.alloc(MB, 97), { level: 0 });
    const project = await open(overlapping({ compressed, method: 8, crc: 1 }));
    const kinds: string[] = [];
    for (const name of ALL) kinds.push((await project.read(name)).kind);
    const failed = Math.floor((50 * MB) / compressed.length);
    expect(kinds).toEqual([
      ...Array<string>(failed).fill("failed"),
      ...Array<string>(ALL.length - failed).fill("stopped"),
    ]);
  }, 30_000);
});

describe("R19: `.gitignore` hostil", () => {
  it("no cuelga el inventario: deja de aplicar reglas y lo dice", { timeout: 30_000 }, async () => {
    const rules = `${"**/a/".repeat(20)}b*\n`.repeat(5000);
    const files = Object.fromEntries(names(2000).map((n) => [`${"a/".repeat(200)}${n}`, ""]));
    const started = performance.now();
    const project = await open(folderInput({ ".gitignore": rules, ...files }));
    expect(performance.now() - started).toBeLessThan(8000);
    expect(project.inventory.files).toHaveLength(2001);
    expect(project.inventory.diagnostics).toContainEqual({
      severity: "warning",
      code: "limit-reached",
      params: { limit: "gitignore" },
      at: null,
    });
  });

  it("miles de carpetas muy hondas gastan el tope y no lo cuelgan", {
    timeout: 30_000,
  }, async () => {
    const empty = source("");
    const deep = names(20_000 - 1).map((n, i) => `d${i}/${"a/".repeat(500)}${n}`);
    const input = folderInput({
      ".gitignore": source("nada\n"),
      ...Object.fromEntries(deep.map((path) => [path, empty])),
    });
    const started = performance.now();
    const project = await open(input);
    expect(performance.now() - started).toBeLessThan(15_000);
    expect(project.inventory.files).toHaveLength(20_000);
    expect(project.inventory.diagnostics.map((d) => d.code)).toContain("limit-reached");
  });
});
