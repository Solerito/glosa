// R3 con contenido binario de verdad: archivos sueltos, `Blob` vacío y vistas parciales.
import { describe, expect, it } from "vitest";
import type { EngineEvent, EngineRequest } from "../src";

const text = async (data: { arrayBuffer(): Promise<ArrayBuffer> }) =>
  new Uint8Array(await data.arrayBuffer());

describe("R3: los binarios salen idénticos tras structuredClone", () => {
  it("cada archivo suelto conserva su contenido, también vacío y con BOM, CRLF y Unicode", async () => {
    const contents = ["", "\ufeffa\r\n", "ñ 😀 \ud800", "a".repeat(100_000)];
    const request: EngineRequest = {
      type: "inventory",
      jobId: "1",
      input: {
        kind: "files",
        origin: { kind: "folder", folderName: "ñ" },
        files: contents.map((content, i) => ({ path: `${i}.ts`, data: new Blob([content]) })),
        omittedFolders: [],
      },
    };
    const copy = structuredClone(request);
    if (copy.type !== "inventory" || copy.input.kind !== "files") throw new Error("otro mensaje");
    expect(copy.input.files.map((file) => file.path)).toEqual(["0.ts", "1.ts", "2.ts", "3.ts"]);
    for (const [i, file] of copy.input.files.entries()) {
      expect(await text(file.data)).toEqual(await text(new Blob([contents[i] ?? ""])));
    }
  });

  it("una exportación que es un trozo de un búfer mayor llega con sus bytes", () => {
    const bytes = new Uint8Array([9, 1, 2, 3, 9]).subarray(1, 4);
    const event: EngineEvent = {
      type: "result",
      jobId: "1",
      payload: { kind: "export", fileName: "a.zip", mimeType: "application/zip", bytes },
    };
    const copy = structuredClone(event);
    if (copy.type !== "result" || copy.payload.kind !== "export") throw new Error("otro mensaje");
    expect([...copy.payload.bytes]).toEqual([1, 2, 3]);
  });
});
