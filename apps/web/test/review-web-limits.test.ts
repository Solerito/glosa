/** Límites de los arreglos de navegación y estado del repaso (3.9). */
import { describe, expect, it, vi } from "vitest";
import { createProjectStore } from "../src/project/store";
import type { ProjectStorage } from "../src/storage/projects";
import type { Supervisor } from "../src/worker/supervisor";

const supervisor = () =>
  ({
    open: () => Promise.resolve({ status: "done", inventory: {} }),
    analyze: () =>
      Promise.resolve({ status: "done", project: { model: {}, sources: [] }, restarts: 0 }),
    cancel: () => {},
    cancelExport: () => {},
    forgetDiagram: () => {},
    progress: () => ({ avoided: [] }),
  }) as unknown as Supervisor;
const zip = () => Promise.resolve({} as never);

describe("review 3.9, limits", () => {
  it("121: deleting an older analysis elsewhere does not say the one on screen is gone", async () => {
    let next = 0;
    const storage = {
      newId: () => `id-${++next}`,
      save: () => Promise.resolve({ ok: true }),
      read: () => Promise.resolve(undefined),
    } as unknown as ProjectStorage;
    const store = createProjectStore(supervisor, storage);
    await store.open("zip", zip);
    await store.analyze();
    await vi.waitFor(() => expect(store.getSave()).toBe("saved"));
    // Una descarga que no sale devuelve el proyecto de antes.
    await store.open("github", () => Promise.reject(new Error("sin red")));
    expect(store.getState()).toMatchObject({ status: "done", id: "id-1" });
    await store.analyze();
    await vi.waitFor(() => expect(store.getSave()).toBe("saved"));
    expect(store.getState()).toMatchObject({ status: "done", id: "id-2" });

    store.removedElsewhere(["id-1"]);
    expect(store.getSave()).toBe("saved");
  });
});
