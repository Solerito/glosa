// En archivo aparte: hay que capturar la memoria antes de que arranque el runtime.
import { describe, expect, it } from "vitest";
import { createCodeParser, GrammarLoadError } from "../src";
import { grammarBytes, nodeHost, readFixture } from "./node-host";

// Ni la base ni los tipos de Node declaran `WebAssembly`: se describe lo que se usa.
interface Memory {
  readonly buffer: ArrayBuffer;
}
const { WebAssembly: wasm } = globalThis as unknown as {
  WebAssembly: { Memory: new (descriptor: object) => Memory };
};

const memories: Memory[] = [];
wasm.Memory = class extends wasm.Memory {
  constructor(descriptor: object) {
    super(descriptor);
    memories.push(this);
  }
};

const heapBytes = () => memories.reduce((sum, memory) => sum + memory.buffer.byteLength, 0);

describe("memoria del runtime", () => {
  it("no crece tras muchos análisis, completos o cortados", async () => {
    const parser = createCodeParser(nodeHost);
    const source = readFixture("ts-basic/cart.ts").repeat(200);
    const run = async (times: number) => {
      for (let i = 0; i < times; i++) {
        let time = 0;
        await parser.parse(
          {
            source,
            grammar: "typescript",
            timeLimitMs: i % 2 === 0 ? 1e9 : 25,
            signal: { aborted: false },
            now: () => (time += 10),
          },
          (tree) => tree.rootNode.childCount,
        );
      }
    };

    await run(20);
    const before = heapBytes();
    // Solo la memoria que crea el motor: si no fuera la que se usa, no crecería al fugar.
    expect(memories).toHaveLength(1);
    // Sin liberar, 300 árboles de este tamaño pasan con mucho de la memoria inicial (32 MB).
    await run(300);
    expect(heapBytes()).toBe(before);
  }, 30_000);

  it("no crece al insistir con una gramática que no carga", async () => {
    const truncated = grammarBytes("csharp").slice(0, 100_000);
    const parser = createCodeParser({ ...nodeHost, loadGrammar: async () => truncated });
    const request = {
      source: "class A {}",
      grammar: "csharp",
      timeLimitMs: 2000,
      signal: { aborted: false },
      now: () => 0,
    };
    const attempt = () =>
      expect(parser.parse(request, () => true)).rejects.toThrow(GrammarLoadError);

    await attempt();
    const before = heapBytes();
    for (let i = 0; i < 50; i++) await attempt();
    expect(heapBytes()).toBe(before);
  }, 30_000);
});
