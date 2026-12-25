import { describe, expect, it, vi } from "vitest";
import { createProjectStore } from "../src/project/store";
import type { ProjectStorage } from "../src/storage/projects";
import type { Supervisor } from "../src/worker/supervisor";

const project = { model: {}, sources: [] } as never;

function supervisor(changes: Partial<Supervisor> = {}): Supervisor {
  return {
    open: () => Promise.resolve({ status: "done", inventory: {} as never }),
    analyze: () => Promise.resolve({ status: "done", project, restarts: 0 }),
    restore: () => Promise.resolve({ status: "done", project }),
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
    ...changes,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

let ids = 0;
const storage = (changes: Partial<ProjectStorage> = {}): ProjectStorage => ({
  newId: () => `id-${++ids}`,
  save: () => Promise.resolve({ ok: true }),
  read: () => Promise.resolve({}),
  ...changes,
});

const zip = () => Promise.resolve({} as never);

describe("saving limits", () => {
  for (const [result, expected] of [
    [{ ok: true }, "saved"],
    [{ ok: false, reason: "quota" }, "quota"],
  ] as const) {
    it(`R10 R13: a save that ends (${expected}) during a failed download is still told`, async () => {
      const saving = deferred<Awaited<ReturnType<ProjectStorage["save"]>>>();
      const save = vi.fn(() => saving.promise);
      const store = createProjectStore(() => supervisor(), storage({ save }));
      await store.open("zip", zip);
      await store.analyze();
      await vi.waitFor(() => expect(save).toHaveBeenCalled());
      const download = deferred<never>();
      const opening = store.open("github", () => download.promise);
      saving.resolve(result);
      await new Promise((resolve) => setTimeout(resolve));
      download.reject(new Error("404"));
      await opening;
      expect(store.getState().status).toBe("done");
      expect(store.getSave()).toBe(expected);
    });
  }

  it("R10: analysing another one while the first is saving gives each its identifier", async () => {
    const first = deferred<{ ok: true }>();
    const save = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValue({ ok: true });
    const store = createProjectStore(() => supervisor(), storage({ save }));
    await store.open("zip", zip);
    await store.analyze();
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    await store.open("zip", zip);
    await store.analyze();
    await vi.waitFor(() => expect(store.getSave()).toBe("saved"));
    first.resolve({ ok: true });
    await new Promise((resolve) => setTimeout(resolve));
    expect(save.mock.calls[0]?.[0]).not.toBe(save.mock.calls[1]?.[0]);
    expect(store.getState()).toMatchObject({ id: save.mock.calls[1]?.[0] });
  });

  it("R10: a failed download while a saved one is opening does not leave it opening forever", async () => {
    const reading = deferred<unknown>();
    const store = createProjectStore(() => supervisor(), storage({ read: () => reading.promise }));
    const restoring = store.openSaved("a");
    const download = deferred<never>();
    const opening = store.open("github", () => download.promise);
    reading.resolve({});
    await restoring;
    download.reject(new Error("404"));
    await opening;
    expect(store.getState().status).not.toBe("restoring");
  });

  it("R15: deleting the open saved project empties the screen", async () => {
    const store = createProjectStore(() => supervisor(), storage());
    await store.openSaved("a");
    store.forget("b");
    expect(store.getState().status).toBe("saved");
    store.forget("a");
    expect(store.getState().status).toBe("idle");
  });
});
