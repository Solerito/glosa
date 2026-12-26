/** Entradas hostiles y límites de la 1.8, con propiedades para las reglas generales. */
import {
  type Inventory,
  type InventoryFile,
  languageAdapters,
  omittedFolderReason,
  openInput,
} from "@glosa/engine";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  type DirectoryHandle,
  fromDirectoryHandle,
  fromFileList,
  InputError,
  MAX_ENTRIES,
} from "../src/input/sources";
import { readView, VIEWS } from "../src/navigation/fragment";
import { buildTree, isIncluded, setIncluded, type TreeNode } from "../src/project/tree";

const fileHandle = (name: string, getFile: () => Promise<File>) => ({
  kind: "file" as const,
  name,
  getFile,
});
const dir = (name: string, children: unknown[]): DirectoryHandle =>
  ({
    kind: "directory",
    name,
    async *values() {
      yield* children as never[];
    },
  }) as DirectoryHandle;
const ok = (name: string) =>
  fileHandle(name, async () => new File(["export const a = 1;\n"], name));

async function inventoryOf(input: Parameters<typeof openInput>[0]) {
  const result = await openInput(input, languageAdapters);
  if (!result.ok) throw new Error(result.code);
  return result.project;
}

describe("R2: folder input", () => {
  it("R2: keeps a file deleted before being read in sight and goes on with the rest", async () => {
    const gone = fileHandle("gone.ts", () =>
      Promise.reject(new DOMException("x", "NotFoundError")),
    );
    const input = await fromDirectoryHandle(dir("p", [gone, ok("kept.ts")]));
    const { inventory } = await inventoryOf(input);

    expect(inventory.files.map((f) => f.path)).toContain("kept.ts");
    // Spec, casos límite: «Queda anotado y el resto sigue».
    expect(JSON.stringify(inventory)).toContain("gone.ts");
  });

  it("R2: a File that can no longer be read is noted at read time, not fatal", async () => {
    const broken = new File(["x"], "gone.ts");
    Object.defineProperty(broken, "arrayBuffer", { value: () => Promise.reject(new Error()) });
    Object.defineProperty(broken, "stream", {
      value: () => {
        throw new Error();
      },
    });
    Object.defineProperty(broken, "slice", { value: () => broken });
    const input = await fromDirectoryHandle(
      dir("p", [fileHandle("gone.ts", async () => broken), ok("kept.ts")]),
    );
    const project = await inventoryOf(input);

    expect(await project.read("gone.ts")).toMatchObject({ kind: "failed" });
    expect(await project.read("kept.ts")).toMatchObject({ kind: "text" });
  });

  it("R2: stops at one file over the maximum", async () => {
    const many = (n: number) =>
      dir(
        "p",
        Array.from({ length: n }, (_, i) => ok(`${i}.ts`)),
      );
    await expect(fromDirectoryHandle(many(MAX_ENTRIES))).resolves.toBeDefined();
    await expect(fromDirectoryHandle(many(MAX_ENTRIES + 1))).rejects.toBeInstanceOf(InputError);
  });

  it("R2: never passes on anything inside an omitted folder (property)", async () => {
    const part = fc.constantFrom("src", "a", "node_modules", ".git", "ñ", "__proto__", "x.ts");
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.array(part, { minLength: 1, maxLength: 4 }), { maxLength: 20 }),
        async (paths) => {
          const list = paths.map((parts) => {
            const file = new File([""], parts.at(-1) as string);
            Object.defineProperty(file, "webkitRelativePath", {
              value: ["root", ...parts].join("/"),
            });
            return file;
          });
          const input = await fromFileList(list);
          if (input.kind !== "files") throw new Error("kind");
          const expected = paths.filter((parts) =>
            parts.slice(0, -1).every((folder) => omittedFolderReason(folder) === null),
          );
          expect(input.files.map((f) => f.path)).toEqual(expected.map((p) => p.join("/")));
        },
      ),
    );
  });
});

describe("R17: fragment", () => {
  it("R17: any fragment gives a registered view (property)", async () => {
    const hostile = fc.oneof(
      fc.string({ unit: "binary" }),
      fc.constantFrom("#vista=%", "#vista=%E0%A4%A", "#vista=__proto__", "#vista=&vista=resumen"),
      fc.string().map((s) => `#vista=${s}`),
    );
    await fc.assert(
      fc.property(hostile, (hash) => {
        expect(Object.keys(VIEWS)).toContain(readView(hash));
      }),
    );
    expect(readView("#vista=resumen&vista=revision")).toBe("resumen");
    // Una vista que no existe es un enlace roto, y los enseña la referencia (fallo 6 del repaso).
    expect(readView("#vista=Resumen")).toBe("referencia");
  });
});

describe("R7: include and exclude", () => {
  const decision = fc.constantFrom<InventoryFile["decision"]>(
    { kind: "include" },
    { kind: "skip", reason: "gitignore", locked: false },
    { kind: "skip", reason: "secret-file", locked: true },
  );
  const paths = fc.uniqueArray(
    fc
      .array(fc.constantFrom("a", "b", "c"), { maxLength: 3 })
      .chain((folders) =>
        fc.constantFrom("x.ts", "y.ts").map((name) => [...folders, name].join("/")),
      ),
    { minLength: 1, maxLength: 15 },
  );
  const files = paths.chain((list) =>
    fc.tuple(
      ...list.map((path) =>
        decision.map(
          (d): InventoryFile => ({
            path,
            size: 1,
            role: "source",
            language: "typescript",
            isTest: false,
            decision: d,
          }),
        ),
      ),
    ),
  );
  const under = (node: TreeNode): InventoryFile[] =>
    node.kind === "file" ? [node.file] : node.children.flatMap(under);
  const nodes = (node: TreeNode): TreeNode[] =>
    node.kind === "file" ? [node] : [node, ...node.children.flatMap(nodes)];

  it("R7: toggling any node changes only what hangs from it and never the locked (property)", async () => {
    await fc.assert(
      fc.property(
        files,
        fc.array(fc.tuple(fc.nat(), fc.boolean()), { minLength: 1, maxLength: 6 }),
        (list, steps) => {
          const tree = buildTree({ files: list, omittedFolders: [] } as unknown as Inventory);
          const all = nodes(tree);
          let overrides = new Map<string, boolean>();
          for (const [index, include] of steps) {
            const node = all[index % all.length] as TreeNode;
            const next = setIncluded(node, include, overrides);
            const inside = new Set(under(node).map((f) => f.path));
            for (const file of list) {
              const locked = file.decision.kind === "skip" && file.decision.locked;
              const want = locked
                ? false
                : inside.has(file.path)
                  ? include
                  : isIncluded(file, overrides);
              expect(isIncluded(file, next)).toBe(want);
              // Solo se guarda lo que difiere de lo propuesto.
              if (next.has(file.path)) {
                expect(next.get(file.path)).not.toBe(file.decision.kind === "include");
              }
            }
            overrides = next;
          }
        },
      ),
    );
  });
});
