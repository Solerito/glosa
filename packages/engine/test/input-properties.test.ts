// Propiedades: con cualquier nombre de entrada el inventario es seguro (R6, R7), y ningún
// contenido hace lanzar (R5).
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { openInput } from "../src/input/open";
import { isSafePath } from "../src/model/paths";
import { folderInput, LANGUAGES, open, source, zipInput } from "./input-helpers";
import { buildZip, SYMLINK_MODE } from "./zip-builder";

const PIECES = [
  ...["a", "b.ts", ".gitignore", "__proto__", "constructor", "node_modules", "__MACOSX", ".env"],
  ...["..", ".", "", "/", "//", "./", "\\", "C:", "\0", "ñ", "😀", " ", "a".repeat(600)],
];
const hostileName = fc.oneof(
  fc.array(fc.constantFrom(...PIECES), { maxLength: 8 }).map((parts) => parts.join("")),
  fc.array(fc.constantFrom(...PIECES), { maxLength: 8 }).map((parts) => parts.join("/")),
  fc.string({ unit: "binary", maxLength: 30 }),
  fc.uint8Array({ maxLength: 30 }),
);

describe("R5 a R7: propiedades de la entrada", () => {
  it("con cualquier nombre, todo lo del inventario es una ruta segura", async () => {
    const entry = fc.record({ name: hostileName, isSymlink: fc.boolean() });
    await fc.assert(
      fc.asyncProperty(fc.array(entry, { maxLength: 12 }), async (entries) => {
        const project = await open(
          zipInput(
            entries.map(({ name, isSymlink }) => ({
              name,
              data: "a",
              mode: isSymlink ? SYMLINK_MODE : 0,
            })),
          ),
        );
        const { files, omittedFolders, diagnostics } = project.inventory;
        for (const { path } of [...files, ...omittedFolders]) {
          expect(isSafePath(path) && path.length <= 1024).toBe(true);
        }
        for (const { params, code } of diagnostics) {
          if (code === "unsafe-path") expect(String(params.path).length).toBeLessThanOrEqual(200);
        }
      }),
      { numRuns: 300 },
    );
  });

  it("R21: con cualquier nombre sin `/`, leer `\\` como separador también es seguro", async () => {
    const pieces = fc.constantFrom(...PIECES.filter((piece) => !piece.includes("/")));
    const name = fc.array(pieces, { maxLength: 8 }).map((parts) => parts.join("\\"));
    await fc.assert(
      fc.asyncProperty(fc.array(name, { maxLength: 8 }), async (names) => {
        const project = await open(zipInput(names.map((n) => ({ name: n, data: "a" }))));
        const { files, omittedFolders } = project.inventory;
        for (const { path } of [...files, ...omittedFolders]) {
          expect(isSafePath(path) && path.length <= 1024).toBe(true);
        }
      }),
      { numRuns: 300 },
    );
  });

  it("con cualquier ruta de una carpeta, lo mismo", async () => {
    const name = fc.oneof(
      fc.array(fc.constantFrom(...PIECES), { maxLength: 6 }).map((parts) => parts.join("/")),
      fc.string({ unit: "binary", maxLength: 30 }),
    );
    await fc.assert(
      fc.asyncProperty(fc.uniqueArray(name, { maxLength: 10 }), async (names) => {
        const empty = source("");
        const input = folderInput(Object.fromEntries(names.map((n) => [n, empty])));
        const { inventory } = await open(input);
        for (const { path } of inventory.files) expect(isSafePath(path)).toBe(true);
      }),
      { numRuns: 200 },
    );
  });

  const valid = buildZip(
    [
      { name: "r/.gitignore", data: "*.log\n" },
      { name: "r/src/a.ts", data: "export const a = 1;\n".repeat(20) },
      { name: "r/b.ts", data: "b", method: 0 },
    ],
    { comment: "comentario" },
  );

  it("con un zip cualquiera o estropeado, resuelve y no lanza", async () => {
    const change = fc.record({
      at: fc.nat({ max: valid.length - 1 }),
      byte: fc.integer({ min: 0, max: 255 }),
    });
    const damaged = fc.array(change, { minLength: 1, maxLength: 6 }).map((changes) => {
      const zip = valid.slice();
      for (const { at, byte } of changes) zip[at] = byte;
      return zip;
    });
    const truncated = fc.nat({ max: valid.length }).map((length) => valid.slice(0, length));
    await fc.assert(
      fc.asyncProperty(fc.oneof(damaged, truncated, fc.uint8Array()), async (zip) => {
        const input = { kind: "zip", origin: { kind: "sample" }, data: source(zip) } as const;
        const result = await openInput(input, LANGUAGES);
        if (!result.ok) return;
        for (const { path } of result.project.inventory.files) await result.project.read(path);
      }),
      { numRuns: 1000 },
    );
  });

  it("con un `.gitignore` de bytes cualesquiera, no lanza", async () => {
    await fc.assert(
      fc.asyncProperty(fc.uint8Array({ maxLength: 300 }), async (rules) => {
        await open(folderInput({ ".gitignore": rules, "a/b.ts": "x", "[a]": "x" }));
      }),
      { numRuns: 300 },
    );
  });
});
