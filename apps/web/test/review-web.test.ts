/** Fallos del repaso (3.9) de navegación y estado. Cada prueba lleva el número del suyo. */
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createCodeParser, type EngineEvent, type ProjectInput } from "@glosa/engine";
import { describe, expect, it, vi } from "vitest";
import { readRoute } from "../src/navigation/fragment";
import { createProjectStore } from "../src/project/store";
import type { ProjectStorage } from "../src/storage/projects";
import { es } from "../src/texts/es";
import { savedProjectTexts } from "../src/texts/es-project";
import { createHandler, sha256 } from "../src/worker/handler";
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

  it("5: nor with sizes in em, measured inside the smallest text that can hold them", () => {
    const css = readFileSync(`${SOURCES}/app/globals.css`, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].flatMap(([, selector, body]) => {
      const size = /font-size:\s*([\d.]+)(em|rem|px)/.exec(body as string);
      if (!size) return [];
      const [, value, unit] = size;
      return (selector as string)
        .split(",")
        .map((one) => ({ selector: one.trim(), value: Number(value), unit: unit as string }));
    });
    const pixels = (rule: (typeof rules)[number]) => rule.value * (rule.unit === "rem" ? 16 : 1);
    const small: string[] = [];
    for (const rule of rules.filter(({ unit }) => unit === "em")) {
      // `.x code` puede ir dentro de cualquier otra cosa de `.x` que fije un tamaño.
      const [scope, ...rest] = rule.selector.split(" ");
      const last = rest.at(-1);
      const around = rules.filter(
        ({ selector, unit }) => unit !== "em" && selector.startsWith(`${scope} `) && last,
      );
      for (const outer of [{ selector: scope as string, value: 1, unit: "rem" }, ...around]) {
        const own = rules.find(({ selector }) => selector === `${outer.selector} ${last}`) ?? rule;
        const size = own.unit === "em" ? own.value * pixels(outer) : pixels(own);
        if (size < 14) small.push(`${rule.selector} dentro de ${outer.selector}: ${size}px`);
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

  it("121: deleting an older analysis here does not touch the one on screen", async () => {
    let next = 0;
    const { store } = await analyzed({ newId: () => `id-${++next}` });
    // Una descarga que no sale devuelve el proyecto de antes.
    await store.open("github", () => Promise.reject(new Error("sin red")));
    await store.analyze();
    await vi.waitFor(() => expect(store.getSave()).toBe("saved"));
    expect(store.getState()).toMatchObject({ status: "done", id: "id-2" });

    store.forget("id-1");
    expect(store.getSave()).toBe("saved");
    expect(store.getState()).toMatchObject({ status: "done", id: "id-2" });
  });

  it("121: the notice does not promise that only closing loses the project", () => {
    expect(savedProjectTexts.removedElsewhere).toMatch(/otro proyecto/);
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

describe("review 3.9, reading the files", () => {
  const ZIP = readFileSync(
    fileURLToPath(new URL("../../../fixtures/github/slugify-main.zip", import.meta.url)),
  );
  const unused = createCodeParser({
    loadRuntime: () => Promise.reject(new Error("sin red")),
    loadGrammar: () => Promise.reject(new Error("sin red")),
  });

  /** Falla las primeras `times` lecturas como WebKit con un archivo fechado en un segundo exacto. */
  function flaky(bytes: Uint8Array, times: number) {
    let left = times;
    return {
      size: bytes.length,
      arrayBuffer: () =>
        left-- > 0
          ? Promise.reject(new DOMException("no está", "NotFoundError"))
          : Promise.resolve(new Uint8Array(bytes).buffer),
    };
  }

  async function inventory(input: ProjectInput) {
    const events: EngineEvent[] = [];
    const handle = createHandler({
      parser: unused,
      post: (event) => events.push(event),
      now: () => 0,
      hash: sha256,
    });
    await handle({ type: "inventory", jobId: "1:1", input });
    return events[0];
  }

  const zip = (times: number): ProjectInput => ({
    kind: "zip",
    origin: { kind: "zip", fileName: "x.zip" },
    data: flaky(ZIP, times),
  });

  it("174: a zip that cannot be read at the first tries is read again", async () => {
    expect(await inventory(zip(10))).toMatchObject({ type: "result" });
  });

  it("174: one that never can is not called damaged", async () => {
    expect(await inventory(zip(Number.POSITIVE_INFINITY))).toMatchObject({
      type: "failure",
      code: "file-unreadable",
    });
    expect(es.errors["file-unreadable" as keyof typeof es.errors]).not.toMatch(/dañado/);
  });

  it("174: the files of a folder are read again too", async () => {
    const source = flaky(new TextEncoder().encode("*.log\n"), 3);
    const event = await inventory({
      kind: "files",
      origin: { kind: "folder", folderName: "demo" },
      files: [
        { path: ".gitignore", data: source },
        { path: "a.ts", data: new Blob(["export const a = 1;\n"]) },
        { path: "b.log", data: new Blob(["x"]) },
      ],
      omittedFolders: [],
    });
    // El `.gitignore` se ha leído: el registro queda ignorado.
    expect(event).toMatchObject({
      payload: {
        inventory: {
          files: [{}, {}, { path: "b.log", decision: { kind: "skip", reason: "gitignore" } }],
        },
      },
    });
  });
});
