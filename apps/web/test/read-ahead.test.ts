import { describe, expect, it } from "vitest";
import { AHEAD_BYTES, AHEAD_FILES, createReadAhead } from "../src/worker/read-ahead";

/** `count` fuentes que apuntan en `asked` cuándo se les pide el contenido. */
function setup(count: number, size = 10) {
  const ahead = createReadAhead();
  const asked: number[] = [];
  const sources = Array.from({ length: count }, (_, i) =>
    ahead.wrap({
      size,
      arrayBuffer: () => {
        asked.push(i);
        return i === 1 ? Promise.reject(new Error("roto")) : Promise.resolve(new ArrayBuffer(i));
      },
    }),
  );
  const read = async (i: number) => (await sources[i]?.arrayBuffer())?.byteLength;
  return { ahead, asked, sources, read };
}

const range = (length: number) => Array.from({ length }, (_, i) => i);

describe("read ahead", () => {
  it("asks for the next files of the window, once each, and in order", async () => {
    const { ahead, asked, sources, read } = setup(20);
    ahead.plan(sources);

    await expect(read(0)).resolves.toBe(0);
    expect(asked).toEqual(range(1 + AHEAD_FILES));
    await expect(read(1)).rejects.toThrow("roto");
    await expect(read(2)).resolves.toBe(2);
    expect(asked).toEqual(range(3 + AHEAD_FILES));
  });

  it("does not hold more bytes than the limit", async () => {
    const { ahead, asked, sources, read } = setup(10, AHEAD_BYTES / 2);
    ahead.plan(sources);
    await read(0);

    expect(asked).toEqual([0, 1, 2]);
  });

  it("does not keep what was delivered", async () => {
    const { ahead, asked, sources, read } = setup(3);
    ahead.plan(sources);
    await read(2);
    await read(2);

    expect(asked).toEqual([2, 2]);
  });

  it("reads only what is asked once the plan is forgotten", async () => {
    const { ahead, asked, sources, read } = setup(5);
    ahead.plan(sources);
    ahead.plan();
    await read(3);

    expect(asked).toEqual([3]);
  });
});
