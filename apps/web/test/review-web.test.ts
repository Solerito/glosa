/** Fallos del repaso (3.9) de navegación y estado. Cada prueba lleva el número del suyo. */
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { readRoute } from "../src/navigation/fragment";
import { createProjectStore } from "../src/project/store";
import type { ProjectStorage } from "../src/storage/projects";
import type { Supervisor } from "../src/worker/supervisor";

const SOURCES = fileURLToPath(new URL("../src", import.meta.url));

/** Quita el bloque `@media` que empieza así, con sus llaves. */
function without(css: string, opening: string): string {
  const start = css.indexOf(opening);
  if (start < 0) return css;
  let depth = 0;
  for (let at = css.indexOf("{", start); at < css.length; at++) {
    if (css[at] === "{") depth += 1;
    if (css[at] === "}" && --depth === 0) return css.slice(0, start) + css.slice(at + 1);
  }
  return css;
}

describe("review 3.9", () => {
  it("5: no text below 14 px, apart from the code at 360 px", () => {
    const small: string[] = [];
    for (const name of readdirSync(SOURCES, { recursive: true }) as string[]) {
      if (!/\.(tsx|css)$/.test(name)) continue;
      let text = readFileSync(`${SOURCES}/${name}`, "utf8");
      if (name.endsWith(".css")) text = without(text, "@media (max-width: 360px)");
      for (const [found] of text.matchAll(/\btext-xs\b|text-\[(?:\d|1[0-3])px\]/g)) {
        small.push(`${name}: ${found}`);
      }
      for (const [found, value, unit] of text.matchAll(/font-size:\s*([\d.]+)(rem|px)/g)) {
        if (Number(value) * (unit === "rem" ? 16 : 1) < 14) small.push(`${name}: ${found}`);
      }
    }
    expect(small).toEqual([]);
  });

  it("6: a view that does not exist is a broken link", () => {
    for (const hash of ["#vista=referenci&simbolo=x", "#vista=constructor", "#vista="]) {
      expect(readRoute(hash), hash).toMatchObject({ view: "referencia", broken: true });
    }
    for (const hash of ["", "#contenido", "#vista=resumen"]) {
      expect(readRoute(hash).broken, hash).toBe(false);
    }
  });

  it("120: opening a saved project removes the notice of the downloaded one", async () => {
    const project = { model: {}, sources: [] } as never;
    const supervisor = {
      restore: () => Promise.resolve({ status: "done", project }),
      cancel: () => {},
      cancelExport: () => {},
      forgetDiagram: () => {},
    } as unknown as Supervisor;
    const storage = { read: () => Promise.resolve({}) } as unknown as ProjectStorage;
    const store = createProjectStore(() => supervisor, storage);
    store.markArrived();
    const listener = vi.fn();
    store.subscribe(listener);
    await store.openSaved("a");
    expect(store.getRepo().arrived).toBe(false);
  });

  const fake = () =>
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

  async function analyzed(changes: Partial<ProjectStorage>) {
    const read = vi.fn(() => Promise.resolve(undefined));
    const storage = {
      newId: () => "id-1",
      save: () => Promise.resolve({ ok: true }),
      read,
      ...changes,
    } as ProjectStorage;
    const store = createProjectStore(fake, storage);
    await store.open("zip", zip);
    await store.analyze();
    await vi.waitFor(() => expect(store.getSave()).not.toBe("saving"));
    return { store, read };
  }

  it("64: the identifier of an open project that could not be saved still means that one", async () => {
    const { store, read } = await analyzed({
      save: () => Promise.resolve({ ok: false, reason: "quota" }),
    });
    expect(await store.openSaved("id-1")).toBe(true);
    expect(store.getState().status).toBe("done");
    expect(read).not.toHaveBeenCalled();
  });

  it("64: and so does the one of an open project whose saved copy was deleted", async () => {
    const { store, read } = await analyzed({});
    store.forget("id-1");
    expect(await store.openSaved("id-1")).toBe(true);
    expect(store.getState().status).toBe("done");
    expect(read).not.toHaveBeenCalled();
  });

  it("121: what another tab deletes stays on screen and is said", async () => {
    const { store } = await analyzed({});
    store.removedElsewhere(["another"]);
    expect(store.getSave()).toBe("saved");
    store.removedElsewhere(["id-1"]);
    expect(store.getSave()).toBe("removed");
    expect(store.getState()).toMatchObject({ status: "done", id: "id-1" });
  });
});
