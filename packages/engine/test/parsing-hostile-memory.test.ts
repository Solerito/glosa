// En archivo aparte: el runtime, global al módulo, queda inservible.
import { describe, expect, it } from "vitest";
import { expectCrash } from "./crash-contract";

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

const MAXIMUM_BYTES = 512 * 1024 * 1024;

describe("código que agota la memoria", () => {
  it("40 KB bastan para llegar al tope de 512 MB, que no se supera", async () => {
    const cause = await expectCrash("javascript", "\na=|-".repeat(8000));
    expect(cause).toMatchObject({ name: "RuntimeError" });
    expect(memories).toHaveLength(1);
    const bytes = memories[0]?.buffer.byteLength ?? 0;
    // Se ha agotado de verdad: no es el fallo de pila de otras entradas.
    expect(bytes).toBeGreaterThan(MAXIMUM_BYTES / 2);
    expect(bytes).toBeLessThanOrEqual(MAXIMUM_BYTES);
  });
});
