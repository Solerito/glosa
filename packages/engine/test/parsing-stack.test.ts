// En archivo aparte: hay que capturar la instancia del runtime antes de que arranque.
import { describe, expect, it } from "vitest";
import { createCodeParser } from "../src";
import { nodeHost } from "./node-host";

interface Imports {
  env: { __stack_pointer: { value: number } };
}
const { WebAssembly: wasm } = globalThis as unknown as {
  WebAssembly: {
    Memory: new (descriptor: object) => { readonly buffer: ArrayBuffer };
    Instance: new (module: object, imports: Imports) => object;
  };
};

const memories: { readonly buffer: ArrayBuffer }[] = [];
wasm.Memory = class extends wasm.Memory {
  constructor(descriptor: object) {
    super(descriptor);
    memories.push(this);
  }
};
const stackPointers: { value: number }[] = [];
wasm.Instance = class extends wasm.Instance {
  constructor(module: object, imports: Imports) {
    super(module, imports);
    stackPointers.push(imports.env.__stack_pointer);
  }
};

const STACK_BYTES = 4 * 1024 * 1024;

describe("pila del wasm", () => {
  it("es la nuestra, de 4 MB, y el peor caso conocido no se le acerca", async () => {
    const parser = createCodeParser(nodeHost);
    const parse = (source: string) =>
      parser.parse(
        {
          source,
          grammar: "javascript",
          timeLimitMs: 10_000,
          signal: { aborted: false },
          now: () => 0,
        },
        (tree) => tree.rootNode.hasError,
      );
    await parse("a");

    const pointer = stackPointers[0];
    if (!pointer) throw new Error("no se ha capturado el runtime");
    const top = pointer.value;
    const bytes = () => new Uint8Array((memories[0] as { buffer: ArrayBuffer }).buffer);
    const bottom = top - STACK_BYTES + 16;
    bytes().fill(0xa5, bottom, top);

    await expect(parse(";!".repeat(2500))).resolves.toEqual({ status: "parsed", value: true });

    const used =
      top -
      (bottom +
        bytes()
          .subarray(bottom, top)
          .findIndex((byte) => byte !== 0xa5));
    // Más de lo que cabe en la de serie (64 KiB) y lejos del fondo de la nuestra.
    expect(used).toBeGreaterThan(64 * 1024);
    expect(used).toBeLessThan(1024 * 1024);
    expect(pointer.value).toBe(top);
  });
});
