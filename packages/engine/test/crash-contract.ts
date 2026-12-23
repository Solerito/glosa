// Lo que tiene que pasar cuando un archivo rompe el runtime. El runtime muere por archivo de
// pruebas, así que cada archivo hostil llama aquí una sola vez.
import { expect, vi } from "vitest";
import { createCodeParser, type ParseRequest, RuntimeCrashedError } from "../src";
import { nodeHost } from "./node-host";

export function request(grammar: string, source: string): ParseRequest {
  return { source, grammar, timeLimitMs: 60_000, signal: { aborted: false }, now: () => 0 };
}

export async function expectCrash(grammar: string, source: string): Promise<unknown> {
  // Emscripten escribe el aborto en la consola antes de lanzar.
  vi.spyOn(console, "error").mockImplementation(() => {});
  const parser = createCodeParser(nodeHost);
  // Deja cargadas las gramáticas, para que la hostil vaya la primera tras el `await`.
  await parser.parse(request(grammar, ""), () => true);
  await parser.parse(request("python", "a = 1"), () => true);

  let release = (_bytes: Uint8Array) => {};
  const slow = createCodeParser({
    loadRuntime: nodeHost.loadRuntime,
    loadGrammar: () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  });
  const waitingForGrammar = slow.parse(request("python", "a = 1"), () => true);

  const use = vi.fn(() => true);
  const hostile = parser.parse(request(grammar, source), use);
  const inFlight = parser.parse(request("python", "a = 1"), use);
  const waiting = expect(inFlight).rejects.toThrow(RuntimeCrashedError);

  const result = await hostile;
  expect(result.status).toBe("crashed");
  await waiting;
  release(await nodeHost.loadGrammar("python"));
  await expect(waitingForGrammar).rejects.toThrow(RuntimeCrashedError);

  await expect(parser.parse(request("python", "a = 1"), use)).rejects.toThrow(RuntimeCrashedError);
  const another = createCodeParser(nodeHost);
  await expect(another.parse(request("python", "a = 1"), use)).rejects.toThrow(RuntimeCrashedError);
  expect(use).not.toHaveBeenCalled();
  return result.status === "crashed" ? result.cause : undefined;
}
