import { describe, expect, it, vi } from "vitest";
import { createCodeParser, type GrammarHost, GrammarLoadError, type ParseRequest } from "../src";
import { FIXTURES, grammarBytes, nodeHost, readFixture } from "./node-host";

function request(grammar: string, source = "x = 1"): ParseRequest {
  return { source, grammar, timeLimitMs: 2000, signal: { aborted: false }, now: () => 0 };
}

const ok = () => true;

function spiedHost() {
  return {
    loadGrammar: vi.fn(nodeHost.loadGrammar),
    loadRuntime: vi.fn(nodeHost.loadRuntime),
  } satisfies GrammarHost;
}

describe("carga de gramáticas", () => {
  it("no pide nada hasta que se analiza, y solo la gramática pedida", async () => {
    const host = spiedHost();
    const parser = createCodeParser(host);
    expect(host.loadRuntime).not.toHaveBeenCalled();
    expect(host.loadGrammar).not.toHaveBeenCalled();

    await parser.parse(request("python"), ok);
    await parser.parse(request("python"), ok);
    expect(host.loadGrammar.mock.calls).toEqual([["python"]]);
  });

  it("carga a la vez las cinco, cada una una sola vez", async () => {
    const host = spiedHost();
    const parser = createCodeParser(host);
    const results = await Promise.all(
      [...FIXTURES, ...FIXTURES].map(([grammar, file]) =>
        parser.parse(request(grammar, readFixture(file)), (tree) => tree.rootNode.hasError),
      ),
    );
    expect(results).toEqual(results.map(() => ({ status: "parsed", value: false })));
    expect(host.loadGrammar).toHaveBeenCalledTimes(FIXTURES.length);
    expect(host.loadRuntime.mock.calls.length).toBeLessThanOrEqual(1);
  });

  it("da un error propio y deja reintentar cuando el host falla", async () => {
    const host = spiedHost();
    host.loadGrammar.mockRejectedValueOnce(new Error("sin conexión"));
    const parser = createCodeParser(host);

    const error = await parser.parse(request("python"), ok).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(GrammarLoadError);
    expect(error).toMatchObject({ grammarId: "python" });
    expect((error as Error).message).toContain('"python"');

    await expect(parser.parse(request("python"), ok)).resolves.toEqual({
      status: "parsed",
      value: true,
    });
    expect(host.loadGrammar).toHaveBeenCalledTimes(2);
  });

  it.each<[string, Uint8Array]>([
    ["una página y no un wasm", new TextEncoder().encode("<p>portal de la red</p>")],
    ["nada", new Uint8Array()],
    ["otra cosa", new Uint8Array([1, 2, 3, 4])],
  ])("si llegan %s, se vuelve a pedir y basta una vez más", async (_case, bytes) => {
    const host = spiedHost();
    host.loadGrammar.mockResolvedValueOnce(bytes);
    const parser = createCodeParser(host);

    const error = await parser.parse(request("python"), ok).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(GrammarLoadError);
    expect(error).toMatchObject({ grammarId: "python" });
    for (let i = 0; i < 2; i++) {
      await expect(parser.parse(request("python"), ok)).resolves.toMatchObject({
        status: "parsed",
      });
    }
    expect(host.loadGrammar).toHaveBeenCalledTimes(2);
  });

  it.each<[string, Uint8Array]>([
    ["llegan cortados", grammarBytes("python").slice(0, 1000)],
    ["cortados a la mitad", grammarBytes("python").slice(0, 200_000)],
  ])("guarda el fallo si los bytes %s, sin matar el runtime", async (_case, bytes) => {
    const host = spiedHost();
    host.loadGrammar.mockResolvedValueOnce(bytes);
    const parser = createCodeParser(host);

    for (let i = 0; i < 3; i++) {
      await expect(parser.parse(request("python"), ok)).rejects.toThrow(GrammarLoadError);
    }
    expect(host.loadGrammar).toHaveBeenCalledTimes(1);
    await expect(parser.parse(request("javascript"), ok)).resolves.toMatchObject({
      status: "parsed",
    });
  });
});
