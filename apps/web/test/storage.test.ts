import { describe, expect, it } from "vitest";
import { MAX_SAVED_ITEMS, saveProject } from "../src/storage/projects";

describe("saveProject", () => {
  it("does not try to copy a project that would close the tab", async () => {
    const symbols = new Array(MAX_SAVED_ITEMS).fill(null);
    const project = { model: { symbols, relations: [null] }, sources: [] } as never;
    // Sin IndexedDB en Node: si llegara a abrirla, diría `unavailable`.
    expect(await saveProject("x", project)).toEqual({ ok: false, reason: "too-large" });
  });

  it("R13 says it is unavailable where there is no database", async () => {
    const project = { model: { symbols: [], relations: [] }, sources: [] } as never;
    expect(await saveProject("x", project)).toEqual({ ok: false, reason: "unavailable" });
  });
});
