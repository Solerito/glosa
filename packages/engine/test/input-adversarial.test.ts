// Pruebas hechas para romper la entrada: rutas que cambian al quitar la raíz, orden de los avisos,
// deflate hostil que no produce bytes y deflate sano partido en muchos bloques.
import { constants, crc32, deflateRawSync, inflateRawSync } from "node:zlib";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { isSafePath } from "../src/model/paths";
import { emptyDynamicBlocks } from "./deflate-hostile";
import { folderInput, MB, open, paths, zipInput } from "./input-helpers";

describe("rutas tras quitar la carpeta raíz", () => {
  it("R6: quitar la raíz no deja una ruta con unidad de Windows", async () => {
    const project = await open(zipInput([{ name: "proj/C:/a.ts" }, { name: "proj/b.ts" }]));
    expect(paths(project).filter((path) => !isSafePath(path))).toEqual([]);
  });

  it("R6: con cualquier combinación de tramos bajo una raíz, todo es seguro", async () => {
    const name = fc
      .array(fc.constantFrom("a", "C:", "d:x.ts", "b.ts", ".", "..", ""), {
        minLength: 1,
        maxLength: 4,
      })
      .map((parts) => `proj/${parts.join("/")}`);
    await fc.assert(
      fc.asyncProperty(fc.array(name, { minLength: 1, maxLength: 6 }), async (names) => {
        const project = await open(zipInput(names.map((entry) => ({ name: entry }))));
        expect(paths(project).filter((path) => !isSafePath(path))).toEqual([]);
      }),
    );
  });
});

describe("orden", () => {
  it("R1: los avisos de rutas inseguras no dependen del orden de entrada", async () => {
    const one = await open(folderInput({ "../a.ts": "", "../b.ts": "" }));
    const other = await open(folderInput({ "../b.ts": "", "../a.ts": "" }));
    expect(other.inventory.diagnostics).toEqual(one.inventory.diagnostics);
  });
});

describe("deflate hostil que no produce ningún byte", () => {
  // 20.000 bloques ocupan 450 KB. Los 3 s son un margen amplio para menos de 1 MB de entrada.
  const compressed = emptyDynamicBlocks(20_000);

  it("el generador escribe deflate válido y vacío", () => {
    expect(inflateRawSync(compressed).length).toBe(0);
  });

  it("R19: un `.gitignore` así no cuelga el inventario", { timeout: 90_000 }, async () => {
    const input = zipInput([{ name: ".gitignore", compressed, data: "" }, { name: "a.ts" }]);
    const start = performance.now();
    await open(input);
    expect(performance.now() - start).toBeLessThan(3_000);
  });

  it("R18: leer una entrada así tiene un tope de trabajo", { timeout: 90_000 }, async () => {
    const project = await open(zipInput([{ name: "a.ts", compressed, data: "" }]));
    const start = performance.now();
    await project.read("a.ts");
    expect(performance.now() - start).toBeLessThan(3_000);
  });
});

describe("deflate sano", () => {
  it("R15: un archivo partido en muchos bloques no se da por dañado", async () => {
    const chunk = fc.record({
      data: fc.uint8Array({ maxLength: 1500 }),
      level: fc.integer({ min: 0, max: 9 }),
      flush: fc.constantFrom(constants.Z_SYNC_FLUSH, constants.Z_FULL_FLUSH),
    });
    await fc.assert(
      fc.asyncProperty(fc.array(chunk, { minLength: 1, maxLength: 12 }), async (chunks) => {
        // Sin NUL, para que se entregue como texto.
        const parts = chunks.map((c) => ({ ...c, data: c.data.map((byte) => byte || 1) }));
        const data = Buffer.concat(parts.map((part) => part.data));
        const compressed = Buffer.concat([
          ...parts.map((p) => deflateRawSync(p.data, { level: p.level, finishFlush: p.flush })),
          deflateRawSync(""),
        ]);
        const project = await open(
          zipInput([{ name: "a.ts", data, compressed, crc: crc32(data) }]),
        );
        const result = await project.read("a.ts");
        expect(result.kind === "text" && Buffer.from(result.bytes).equals(data)).toBe(true);
      }),
      { numRuns: 300 },
    );
  });
});

describe("lecturas a la vez", () => {
  /** Todos comparten el mismo búfer: 300 MB leídos sin retener 300 MB. */
  const shared = new Uint8Array(MB).fill(97).buffer;
  const file = { size: MB, arrayBuffer: async () => shared };

  it("R18: cerca de los 300 MB, a la vez se cortan en el mismo byte que en fila", async () => {
    const names = Array.from({ length: 303 }, (_, i) => `f${i}.ts`);
    const project = await open(folderInput(Object.fromEntries(names.map((n) => [n, file]))));
    const kind = (path: string) => project.read(path).then((result) => result.kind);
    // Cada ruta dos veces: tras pasarse, ninguna lectura posterior entrega nada.
    const kinds = await Promise.all([...names, ...names].map(kind));
    expect(kinds.filter((k) => k === "text")).toHaveLength(300);
    expect(kinds.filter((k) => k === "stopped")).toHaveLength(306);
    expect(await kind("f0.ts")).toBe("stopped");
  });
});
