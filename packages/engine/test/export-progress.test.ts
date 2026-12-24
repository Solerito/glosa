// El progreso de `exportProject`: R1 de la 1.12.
import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { exportProject, languageAdapters, openInput, type StoredProject } from "../src";
import { analyze, fixtureFiles } from "./analyze-helpers";
import { OPTIONS } from "./export-helpers";
import { largeProject } from "./export-large";

interface Seen {
  done: number;
  total: number;
}

function run(project: StoredProject, options = OPTIONS) {
  const seen: Seen[] = [];
  const result = exportProject(project, options, (progress) => seen.push(progress));
  if (!result.ok) throw new Error(result.reason);
  return { result, seen, files: Object.keys(unzipSync(result.bytes)) };
}

function expectOrdered(seen: Seen[], total: number): void {
  expect(seen[0]).toEqual({ done: 0, total });
  expect(seen.at(-1)).toEqual({ done: total, total });
  for (const [at, progress] of seen.entries()) {
    expect(progress.total).toBe(total);
    expect(progress.done).toBeGreaterThan(seen[at - 1]?.done ?? -1);
  }
}

describe("progreso al exportar", () => {
  it("cuenta los archivos del zip: empieza en cero, no baja y acaba en el total", async () => {
    const project = await analyze(fixtureFiles("ts-api"));
    const { seen, files } = run(project);
    expectOrdered(seen, files.length);
    const bare = run(project, { ...OPTIONS, include: { reference: false, diagrams: false } });
    expectOrdered(bare.seen, bare.files.length);
  });

  it("en un proyecto grande avisa muchas veces, pero no por cada archivo", async () => {
    const { seen, files } = run(await largeProject(1500));
    expectOrdered(seen, files.length);
    expect(seen.length).toBeGreaterThan(10);
    expect(seen.length).toBeLessThan(files.length / 10);
    // Entre dos avisos no hay más de cien archivos.
    for (let at = 1; at < seen.length; at += 1) {
      expect((seen[at] as Seen).done - (seen[at - 1] as Seen).done).toBeLessThanOrEqual(100);
    }
  });

  it("los bytes son los mismos con y sin aviso, y el zip se abre", async () => {
    const project = await largeProject(300);
    const silent = exportProject(project, OPTIONS);
    const { result, files } = run(structuredClone(project));
    if (!silent.ok) throw new Error(silent.reason);
    expect(Buffer.from(silent.bytes).equals(Buffer.from(result.bytes))).toBe(true);
    expect(strFromU8(unzipSync(result.bytes)["indice.md"] as Uint8Array)).toContain("# `grande`");
    const opened = await openInput(
      {
        kind: "zip",
        origin: { kind: "zip", fileName: result.fileName },
        data: new Blob([result.bytes as Uint8Array<ArrayBuffer>]),
      },
      languageAdapters,
    );
    if (!opened.ok) throw new Error(opened.code);
    expect(opened.project.inventory.diagnostics).toEqual([]);
    expect(opened.project.inventory.files.length).toBe(files.length);
  });
});
