// El índice del zip y la descompresión con topes.
import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { extractEntry } from "../src/input/zip-content";
import { readZipDirectory, type ZipEntry } from "../src/input/zip-directory";
import { MB, zeroBomb } from "./input-helpers";
import { buildZip, SYMLINK_MODE, type ZipEntrySpec } from "./zip-builder";

const text = (bytes: Uint8Array) => Buffer.from(bytes).toString("utf8");
/** El deflate de un texto, seguido de bytes que no son suyos. */
const withTail = (content: string, length: number) =>
  Buffer.concat([deflateRawSync(content), Buffer.alloc(length, 0x55)]);

function entriesOf(zip: Uint8Array): ZipEntry[] {
  const result = readZipDirectory(zip);
  if (!result.ok) throw new Error(result.code);
  return result.entries;
}

function extract(spec: ZipEntrySpec, totalRemaining = 300 * MB, packedRemaining = 50 * MB) {
  const zip = buildZip([spec]);
  const [entry] = entriesOf(zip);
  if (!entry) throw new Error("sin entrada");
  return extractEntry(zip, entry, totalRemaining, packedRemaining);
}

describe("R4, R5, R18: readZipDirectory", () => {
  it("lee nombres, tamaños y enlaces simbólicos sin descomprimir", () => {
    const zip = buildZip(
      [
        { name: "a.ts", data: "uno" },
        { name: "b.ts", data: "a.ts", method: 0, mode: SYMLINK_MODE },
      ],
      { comment: "0123456789abcdef0123456789abcdef01234567" },
    );
    expect(entriesOf(zip).map((e) => [e.name, e.size, e.isSymlink])).toEqual([
      ["a.ts", 3, false],
      ["b.ts", 4, true],
    ]);
  });

  it("admite un zip sin entradas", () => {
    expect(entriesOf(buildZip([]))).toEqual([]);
  });

  it("decodifica UTF-8 aunque no esté marcado y, si no es válido, CP437", () => {
    const zip = buildZip([
      { name: "año.ts" },
      { name: new Uint8Array([0x61, 0xa4, 0x6f, 0x2e, 0x74, 0x73]) },
      { name: new Uint8Array([0x80, 0xfe, 0xe1]) },
    ]);
    expect(entriesOf(zip).map((e) => e.name)).toEqual(["año.ts", "año.ts", "Ç■ß"]);
  });

  it("decodifica entero un nombre CP437 largo", () => {
    const [entry] = entriesOf(buildZip([{ name: Buffer.alloc(4000, 0xa4) }]));
    expect(entry?.name).toBe("ñ".repeat(4000));
    expect(entry?.isOverlong).toBe(false);
  });

  it("de un nombre que ya pasa del máximo solo decodifica el principio", () => {
    const [entry] = entriesOf(buildZip([{ name: "ñ".repeat(30_000) }]));
    expect(entry?.isOverlong).toBe(true);
    expect(entry?.name).toBe("ñ".repeat(400));
  });

  it.each([
    ["0 bytes", new Uint8Array(0)],
    ["un texto", new Uint8Array(Buffer.from("esto no es un zip, aunque se llame .zip"))],
    ["truncado", buildZip([{ name: "a.ts", data: "uno" }]).slice(0, -4)],
    ["desplazamiento del índice fuera", buildZip([{ name: "a" }], { directoryOffset: 10_000 })],
    ["tamaño del índice falso", buildZip([{ name: "a" }], { directorySize: 10_000 })],
    ["índice a medias", buildZip([{ name: "a" }], { directorySize: 10 })],
    ["menos entradas de las que dice", buildZip([{ name: "a" }], { totalEntries: 2 })],
    ["más entradas de las que dice", buildZip([{ name: "a" }, { name: "b" }], { totalEntries: 1 })],
    ["una entrada cifrada", buildZip([{ name: "a" }, { name: "b", flags: 1 }])],
    ["ZIP64", buildZip([{ name: "a" }], { directoryOffset: 0xffffffff })],
  ])("rechaza %s como ilegible", (_, zip) => {
    expect(readZipDirectory(zip)).toEqual({ ok: false, code: "input-unreadable" });
  });

  it("admite 20.000 entradas y rechaza 20.001, aunque el final diga que hay una", () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `f${i}`, method: 0 }));
    expect(entriesOf(buildZip(many(20_000)))).toHaveLength(20_000);

    const tooMany = { ok: false, code: "too-many-entries" };
    expect(readZipDirectory(buildZip(many(20_001)))).toEqual(tooMany);
    expect(readZipDirectory(buildZip(many(20_001), { totalEntries: 1 }))).toEqual(tooMany);
    expect(readZipDirectory(buildZip([], { totalEntries: 0xffff }))).toEqual(tooMany);
  });
});

describe("R15, R18: extractEntry", () => {
  it.each([0, 8])("devuelve los bytes con el método %i", async (method) => {
    const result = await extract({ name: "a", data: "hola\r\n", method });
    expect(result.kind).toBe("ok");
    expect(result.kind === "ok" && text(result.bytes)).toBe("hola\r\n");
    expect(result.produced).toBe(6);
  });

  it("devuelve una copia, no una vista del zip", async () => {
    const result = await extract({ name: "a", data: "hola", method: 0 });
    expect(result.kind === "ok" && result.bytes.buffer.byteLength).toBe(4);
  });

  it("admite un archivo vacío", async () => {
    expect(await extract({ name: "a", data: "" })).toMatchObject({ kind: "ok", produced: 0 });
    expect(await extract({ name: "a", data: "", method: 0 })).toMatchObject({ kind: "ok" });
  });

  it.each([
    ["método desconocido", { method: 12 }],
    ["CRC que no cuadra", { crc: 1 }],
    ["tamaño declarado menor", { declaredSize: 2 }],
    ["tamaño declarado mayor", { declaredSize: 9 }],
    ["datos dañados", { compressed: new Uint8Array([0xff, 0xff, 0xff, 0xff]) }],
    ["datos truncados", { compressed: deflateRawSync("hola hola hola").subarray(0, 3) }],
    ["sin datos comprimidos", { compressed: new Uint8Array(0) }],
    ["bytes de sobra detrás del final", { compressed: withTail("hola", 3) }],
    ["mucho de sobra detrás del final", { compressed: withTail("hola", MB) }],
    ["sobra más de lo que se llega a leer", { compressed: withTail("hola", 2 * MB) }],
    ["tamaño comprimido fuera del zip", { declaredCompressedSize: 100_000 }],
    ["cabecera local fuera del zip", { localOffset: 100_000 }],
    ["cabecera local que no lo es", { localOffset: 1 }],
  ])("da failed con %s", async (_, override) => {
    expect((await extract({ name: "a", data: "hola", ...override })).kind).toBe("failed");
  });

  it.each([0, 8])("con el método %i admite 1 MB justo y corta con un byte más", async (method) => {
    expect((await extract({ name: "a", data: Buffer.alloc(MB), method })).kind).toBe("ok");
    expect((await extract({ name: "a", data: Buffer.alloc(MB + 1), method })).kind).toBe(
      "too-large",
    );
  });

  it("corta una bomba de 200 MB declarada como 1 KB sin descomprimirla entera", async () => {
    const bomb = zeroBomb(200);
    const result = await extract({ name: "a", ...bomb, declaredSize: 1024 });
    expect(result.kind).toBe("too-large");
    expect(result.produced).toBeGreaterThan(MB);
    expect(result.produced).toBeLessThan(2 * MB);
    // Tampoco se le da entero lo comprimido. Node encola hasta 64 KB sin descomprimir (16 en
    // Windows), así que la bomba comprimida tiene que ocupar bastante más.
    expect(bomb.compressed.length).toBeGreaterThan(3 * 65_536);
    expect(result.packed).toBeLessThan(bomb.compressed.length / 2);
  });

  it("corta en cuanto se pasa de lo que queda del total", async () => {
    const result = await extract({ name: "a", data: Buffer.alloc(MB) }, 1000);
    expect(result.kind).toBe("over-total");
    expect(result.produced).toBeLessThan(MB);
    expect((await extract({ name: "a", data: "hola" }, 4)).kind).toBe("ok");
    expect((await extract({ name: "a", data: "hola" }, 3)).kind).toBe("over-total");
    expect((await extract({ name: "a", data: "hola", method: 0 }, 3)).kind).toBe("over-total");
  });

  it.each([0, 8])(
    "con el método %i cuenta lo comprimido y no pasa de lo que queda",
    async (method) => {
      const spec = { name: "a", data: "hola hola", method };
      const size = method === 0 ? 9 : deflateRawSync("hola hola").length;
      expect(await extract(spec, 300 * MB, size)).toMatchObject({ kind: "ok", packed: size });
      expect((await extract(spec, 300 * MB, size - 1)).kind).toBe("over-total");
      expect((await extract(spec, 300 * MB, 0)).kind).toBe("over-total");
    },
  );

  it("cuenta lo comprimido aunque la entrada falle", async () => {
    const result = await extract({ name: "a", data: "hola", crc: 1 });
    expect(result).toMatchObject({ kind: "failed", packed: deflateRawSync("hola").length });
  });

  it.each([
    ["sin comprimir", 0],
    ["muy comprimidos", 9],
  ])("admite varios bloques %s", async (_, level) => {
    // Seudoaleatorio y siempre igual: así los bloques no se comprimen del todo.
    const data = Buffer.from(
      Uint8Array.from({ length: 300_000 }, (_, i) => (Math.imul(i, 2_654_435_761) >>> 13) % 61),
    );
    const result = await extract({
      name: "a",
      data,
      compressed: deflateRawSync(data, { level }),
    });
    expect(result.kind === "ok" && Buffer.from(result.bytes).equals(data)).toBe(true);
  });
});
