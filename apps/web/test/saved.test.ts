import { createCodeParser, type EngineEvent } from "@glosa/engine";
import { describe, expect, it, vi } from "vitest";
import { readProjectId, readRoute, routeHref, setProjectId } from "../src/navigation/fragment";
import { createProjectStore } from "../src/project/store";
import type { ProjectStorage } from "../src/storage/projects";
import { createHandler, sha256 } from "../src/worker/handler";
import type { RestoreOutcome, Supervisor } from "../src/worker/supervisor";

const ID = "0f8fad5b-d9cb-469f-a165-70867728950e";
const project = { model: {}, sources: [] } as never;

function supervisor(restored: RestoreOutcome = { status: "done", project }): Supervisor {
  return {
    open: () => Promise.resolve({ status: "done", inventory: {} as never }),
    analyze: () => Promise.resolve({ status: "done", project, restarts: 0 }),
    restore: vi.fn(() => Promise.resolve(restored)),
    cancel: () => {},
    exportDocs: () => new Promise(() => {}),
    cancelExport: () => {},
    layout: () => new Promise(() => {}),
    cancelLayout: () => {},
    diagram: () => new Promise(() => {}),
    cancelDiagram: () => {},
    forgetDiagram: () => {},
    prepareLayout: () => {},
    progress: () => ({ avoided: [] }) as never,
    highlight: () => Promise.resolve({ status: "skipped" }),
  };
}

const storage = (changes: Partial<ProjectStorage> = {}): ProjectStorage => ({
  newId: () => ID,
  save: () => Promise.resolve({ ok: true }),
  read: () => Promise.resolve({}),
  ...changes,
});

async function analyzed(changes?: Partial<ProjectStorage>) {
  const store = createProjectStore(() => supervisor(), storage(changes));
  await store.open("zip", () => Promise.resolve({} as never));
  await store.analyze();
  await vi.waitFor(() => expect(store.getSave()).not.toBe("saving"));
  return store;
}

describe("saving", () => {
  it("R10 saves after the analysis and says so", async () => {
    const save = vi.fn(() => Promise.resolve({ ok: true as const }));
    const store = await analyzed({ save });
    expect(save).toHaveBeenCalledWith(ID, project);
    expect(store.getSave()).toBe("saved");
    expect(store.getState()).toMatchObject({ status: "done", id: ID });
  });

  it("R13 keeps the project open when there is no room", async () => {
    const store = await analyzed({
      save: () => Promise.resolve({ ok: false, reason: "quota" }),
    });
    expect(store.getSave()).toBe("quota");
    expect(store.getState()).toMatchObject({ status: "done", id: null });
  });

  it("R13 goes on without a way to make an identifier", async () => {
    const store = createProjectStore(
      () => supervisor(),
      storage({
        newId: () => {
          throw new Error("insecure");
        },
      }),
    );
    await store.open("zip", () => Promise.resolve({} as never));
    await store.analyze();
    expect(store.getSave()).toBe("unavailable");
    expect(store.getState()).toMatchObject({ status: "done", id: null });
  });

  it("R11 forgets the identifier of what has been deleted", async () => {
    const store = await analyzed();
    store.forget("another");
    expect(store.getState()).toMatchObject({ id: ID });
    store.forget(null);
    expect(store.getState()).toMatchObject({ status: "done", id: null });
  });
});

describe("opening a saved project", () => {
  it("R12 opens what the worker accepts", async () => {
    const store = createProjectStore(() => supervisor(), storage());
    expect(await store.openSaved(ID)).toBe(true);
    expect(store.getState()).toEqual({ status: "saved", id: ID, project });
  });

  it("says that it is no longer there", async () => {
    const fake = supervisor();
    const store = createProjectStore(
      () => fake,
      storage({ read: () => Promise.resolve(undefined) }),
    );
    expect(await store.openSaved(ID)).toBe(false);
    expect(store.getState()).toEqual({ status: "missing", id: ID });
    expect(fake.restore).not.toHaveBeenCalled();
  });

  it("R15 deleting one while it is opening does not bring it back", async () => {
    let finish: (stored: unknown) => void = () => {};
    const read = () =>
      new Promise<unknown>((resolve) => {
        finish = resolve;
      });
    const store = createProjectStore(() => supervisor(), storage({ read }));
    const restoring = store.openSaved(ID);
    store.forget(ID);
    finish({});
    expect(await restoring).toBe(false);
    expect(store.getState().status).toBe("idle");
  });

  it("R12 keeps the reason of a damaged one", async () => {
    const failed: RestoreOutcome = {
      status: "failed",
      error: { code: "stored-invalid", params: {} },
    };
    const store = createProjectStore(() => supervisor(failed), storage());
    await store.openSaved(ID);
    expect(store.getState()).toEqual({ status: "unreadable", id: ID, code: "stored-invalid" });
  });

  it("R13 says when the database cannot be read", async () => {
    const store = createProjectStore(
      () => supervisor(),
      storage({ read: () => Promise.reject(new Error("blocked")) }),
    );
    await store.openSaved(ID);
    expect(store.getState()).toMatchObject({ status: "unreadable", code: "storage" });
  });

  it("R12 validates in the worker without trusting anything", async () => {
    const events: EngineEvent[] = [];
    const handle = createHandler({
      parser: createCodeParser({
        loadRuntime: () => Promise.reject(new Error("sin red")),
        loadGrammar: () => Promise.reject(new Error("sin red")),
      }),
      post: (event) => events.push(event),
      now: () => 0,
      hash: sha256,
    });
    await handle({ type: "open", jobId: "a", stored: { model: { modelVersion: 999 } } });
    await handle({ type: "open", jobId: "b", stored: "<img>" });
    expect(events).toMatchObject([
      { type: "failure", jobId: "a", code: "stored-version" },
      { type: "failure", jobId: "b", code: "stored-invalid" },
    ]);
  });
});

describe("identifier in the fragment", () => {
  it("R16 goes at the end and leaves the rest of the link as it was", () => {
    setProjectId(ID);
    const href = routeHref({ module: "src/a.ts" });
    expect(href).toBe(`#vista=referencia&modulo=src%2Fa.ts&proyecto=${ID}`);
    expect(readProjectId(href)).toBe(ID);
    expect(readRoute(href)).toMatchObject({ module: "src/a.ts", broken: false });
    setProjectId(null);
    expect(routeHref({})).toBe("#vista=referencia");
  });

  it("ignores anything that is not an identifier", () => {
    expect(readProjectId("#vista=referencia&proyecto=__proto__")).toBeNull();
    expect(readProjectId(`#vista=referencia&proyecto=${ID}x`)).toBeNull();
  });
});
