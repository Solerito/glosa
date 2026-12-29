import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Inventory, InventoryFile } from "@glosa/engine";
import { describe, expect, it } from "vitest";
import {
  type DirectoryHandle,
  fromDirectoryHandle,
  fromFileList,
  readDrop,
} from "../src/input/sources";
import { readView } from "../src/navigation/fragment";
import { createProjectStore } from "../src/project/store";
import { groupDiagnostics } from "../src/project/summary";
import { buildTree, countFolders, setIncluded, summarizeSelection } from "../src/project/tree";
import { limitTexts } from "../src/texts/es-project";
import type { OpenOutcome, Supervisor } from "../src/worker/supervisor";

const file = (path: string, decision: InventoryFile["decision"] = { kind: "include" }) => ({
  path,
  size: 10,
  role: "source" as const,
  language: "typescript",
  isTest: false,
  decision,
});

const inventory: Inventory = {
  name: "demo",
  origin: { kind: "folder", folderName: "demo" },
  files: [
    file("src/a.ts"),
    file("src/b.ts", { kind: "skip", reason: "gitignore", locked: false }),
    file("src/.env", { kind: "skip", reason: "secret-file", locked: true }),
    file("z.ts"),
  ],
  omittedFolders: [{ path: "node_modules", reason: "dependency" }],
  diagnostics: [],
};

describe("selection", () => {
  it("builds the tree with folders first and omitted folders", () => {
    const tree = buildTree(inventory);
    expect(tree.children.map((child) => child.name)).toEqual(["node_modules", "src", "z.ts"]);
    expect(countFolders(tree, new Map()).get("src")).toEqual({
      files: 3,
      included: 1,
      toggleable: 2,
    });
  });

  it("toggles a folder without touching what is locked and can go back", () => {
    const tree = buildTree(inventory);
    const src = tree.children[1];
    if (!src) throw new Error("sin src");
    const all = setIncluded(src, true, new Map());
    expect([...all]).toEqual([["src/b.ts", true]]);
    expect(summarizeSelection(inventory, all)).toMatchObject({ included: 3, ignored: 1 });
    expect([...setIncluded(src, false, all)]).toEqual([["src/a.ts", false]]);
  });
});

describe("inputs", () => {
  it("drops the omitted folders of a file list and keeps the chosen folder name", async () => {
    const chosen = ["build/src/a.ts", "build/node_modules/x/y.js", "build/.git/HEAD"].map(
      (path) => {
        const made = new File(["x"], path.split("/").at(-1) ?? "");
        Object.defineProperty(made, "webkitRelativePath", { value: path });
        return made;
      },
    );

    await expect(fromFileList(chosen)).resolves.toMatchObject({
      origin: { folderName: "build" },
      files: [{ path: "src/a.ts" }],
      omittedFolders: [
        { path: "node_modules", reason: "dependency" },
        { path: ".git", reason: "generated" },
      ],
    });
  });

  it("only accepts one zip or one folder when dropping", () => {
    const transfer = (...names: string[]) =>
      ({
        items: names.map((name) => ({ kind: "file", getAsFile: () => new File(["x"], name) })),
      }) as unknown as DataTransfer;

    expect(readDrop(transfer("a.ZIP"))?.source).toBe("zip");
    expect(readDrop(transfer("a.txt"))).toBeNull();
    expect(readDrop(transfer("a.zip", "b.zip"))).toBeNull();
  });
});

describe("store", () => {
  it("does not let an older action paint over a newer one", async () => {
    const pending: ((outcome: OpenOutcome) => void)[] = [];
    const supervisor: Supervisor = {
      open: () => new Promise((resolve) => pending.push(resolve)),
      analyze: () => new Promise(() => {}),
      restore: () => new Promise(() => {}),
      cancel: () => {},
      exportDocs: () => new Promise(() => {}),
      cancelExport: () => {},
      layout: () => new Promise(() => {}),
      cancelLayout: () => {},
      diagram: () => new Promise(() => {}),
      cancelDiagram: () => {},
      forgetDiagram: () => {},
      prepareLayout: () => {},
      progress: () => ({}) as never,
      highlight: () => Promise.resolve({ status: "skipped" }),
    };
    const store = createProjectStore(() => supervisor);
    const read = () => Promise.resolve({} as never);
    const first = store.open("zip", read);
    await Promise.resolve();
    const second = store.open("sample", read);
    await new Promise((resolve) => setTimeout(resolve));
    pending[1]?.({ status: "done", inventory });
    pending[0]?.({ status: "failed", error: { code: "internal", params: {} } });

    expect(await first).toBe(false);
    expect(await second).toBe(true);
    expect(store.getState().status).toBe("review");
  });
});

describe("views", () => {
  it("reads only the registered views from the fragment", () => {
    expect(readView("#vista=resumen")).toBe("resumen");
    // Una vista que no existe es un enlace roto, y los enseña la referencia (fallo 6 del repaso).
    expect(readView("#vista=constructor")).toBe("referencia");
    expect(readView("")).toBe("revision");
  });
});

describe("texts", () => {
  // Los códigos tipados los comprueba `pnpm typecheck`; los de `params.limit` son texto libre.
  it("has a text for every limit the engine can report", () => {
    const root = fileURLToPath(new URL("../../../packages/engine/src", import.meta.url));
    const code = readdirSync(root, { recursive: true, encoding: "utf-8" })
      .filter((name) => name.endsWith(".ts"))
      .map((name) => readFileSync(`${root}/${name}`, "utf-8"))
      .join("\n");
    const found = new Set<string>();
    // `limit: "x"`, `limits.add("x")` y la lista de topes de `extract`.
    for (const pattern of [/limit: "([a-z-]+)"/g, /limits\.add\("([a-z-]+)"\)/g]) {
      for (const [, limit] of code.matchAll(pattern)) found.add(limit as string);
    }
    const declared = code.match(/limits = new Set<([^>]+)>/)?.[1] ?? "";
    for (const [, limit] of declared.matchAll(/"([a-z-]+)"/g)) found.add(limit as string);

    expect(found.size).toBeGreaterThanOrEqual(11);
    expect([...found].filter((limit) => !limitTexts[limit])).toEqual([]);
  });

  it("groups diagnostics by code and limit", () => {
    const groups = groupDiagnostics(
      ["a.ts", "b.ts"].map((path) => ({
        severity: "warning",
        code: "limit-reached",
        params: { limit: "symbols" },
        at: { path, span: null },
      })),
    );
    expect(groups).toMatchObject([
      { code: "limit-reached", limit: "symbols", items: [{ path: "a.ts" }, { path: "b.ts" }] },
    ]);
  });
});

describe("store after the analysis", () => {
  const supervisor = (outcome: Awaited<ReturnType<Supervisor["analyze"]>>): Supervisor => ({
    open: () => Promise.resolve({ status: "done", inventory }),
    analyze: () => Promise.resolve(outcome),
    restore: () => new Promise(() => {}),
    cancel: () => {},
    exportDocs: () => new Promise(() => {}),
    cancelExport: () => {},
    layout: () => new Promise(() => {}),
    cancelLayout: () => {},
    diagram: () => new Promise(() => {}),
    cancelDiagram: () => {},
    forgetDiagram: () => {},
    prepareLayout: () => {},
    progress: () => ({ avoided: [{ path: "a.ts", reason: "crashed" }] }) as never,
    highlight: () => Promise.resolve({ status: "skipped" }),
  });

  it("keeps the result when the choices change", async () => {
    const project = {} as never;
    const store = createProjectStore(() => supervisor({ status: "done", project, restarts: 0 }));
    await store.open("zip", () => Promise.resolve({} as never));
    await store.analyze();
    const choices = new Map([["z.ts", false]]);
    store.setOverrides(choices);

    expect(store.getState()).toMatchObject({
      status: "done",
      overrides: choices,
      analyzed: new Map(),
    });
  });

  it("keeps what was being avoided when it gives up", async () => {
    const error = { code: "too-many-restarts" as const, params: {} };
    const store = createProjectStore(() => supervisor({ status: "failed", error }));
    await store.open("zip", () => Promise.resolve({} as never));
    await store.analyze();

    expect(store.getState()).toMatchObject({
      status: "failed",
      avoided: [{ path: "a.ts", reason: "crashed" }],
    });
  });
});

describe("walking a folder", () => {
  it("stops as soon as it is cancelled", async () => {
    const controller = new AbortController();
    let read = 0;
    const handle: DirectoryHandle = {
      kind: "directory",
      name: "p",
      async *values() {
        for (const name of ["a.ts", "b.ts", "c.ts"]) {
          yield {
            kind: "file",
            name,
            getFile: async () => {
              read += 1;
              controller.abort();
              return new File([""], name);
            },
          };
        }
      },
    };

    await expect(fromDirectoryHandle(handle, controller.signal)).rejects.toThrow();
    expect(read).toBe(1);
  });
});
