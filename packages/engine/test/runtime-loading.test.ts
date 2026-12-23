// En archivo aparte: el runtime es global y aquí tiene que estar sin arrancar.
import { describe, expect, it, vi } from "vitest";
import { createCodeParser, type ParseRequest, RuntimeLoadError } from "../src";
import { nodeHost } from "./node-host";

const request: ParseRequest = {
  source: "x = 1",
  grammar: "python",
  timeLimitMs: 2000,
  signal: { aborted: false },
  now: () => 0,
};

describe("carga del runtime", () => {
  it("falla con error propio, se reintenta y arranca una sola vez", async () => {
    // Emscripten escribe el aborto en la consola antes de rechazar.
    vi.spyOn(console, "error").mockImplementation(() => {});
    const loadRuntime = vi.fn(nodeHost.loadRuntime);
    const real = await nodeHost.loadRuntime();
    // Un módulo válido y vacío: instancia, pero no trae `malloc`.
    const empty = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]);
    const broken = [new Uint8Array([1, 2, 3, 4]), real.slice(0, 1000), empty];
    for (const bytes of broken) loadRuntime.mockResolvedValueOnce(bytes);
    const host = { loadGrammar: nodeHost.loadGrammar, loadRuntime };
    const first = createCodeParser(host);
    const second = createCodeParser(host);

    const errors: unknown[] = [];
    for (const _ of broken) {
      errors.push(await first.parse(request, () => true).catch((error: unknown) => error));
    }
    for (const error of errors) {
      expect(error).toBeInstanceOf(RuntimeLoadError);
      expect((error as Error).message).not.toContain("python");
    }
    expect((errors.at(-1) as Error).message).toContain("`malloc`");

    const results = await Promise.all([
      first.parse(request, () => true),
      second.parse(request, () => true),
    ]);
    expect(results.map((result) => result.status)).toEqual(["parsed", "parsed"]);
    expect(loadRuntime).toHaveBeenCalledTimes(4);
  });
});
