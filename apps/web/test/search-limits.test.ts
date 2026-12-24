import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { buildSearchIndex, type Hit, searchDocuments } from "../src/search";

const hit = (name: string, id: number, changes: Partial<Hit> = {}): Hit => ({
  id,
  kind: "function",
  name,
  path: `src/m${id}/x.ts`,
  summary: "",
  exported: true,
  target: {},
  ...changes,
});
const index = (names: string[]) => buildSearchIndex(names.map((name, id) => hit(name, id)));
const found = async (names: string[], query: string) =>
  (await index(names)).search(query).map((item) => item.name);

describe("search limits", () => {
  it("R2: the case typed does not matter (lowercase name, camelCase query)", async () => {
    expect(await found(["readfile"], "readFile")).toContain("readfile");
  });

  it("R3: an exact name that is only symbols comes out first", async () => {
    expect((await found(["$", "other"], "$"))[0]).toBe("$");
  });

  it("R2: property, a plain name is found however it is capitalised", async () => {
    const word = fc.stringMatching(/^[a-z]{3,12}$/);
    const flags = fc.array(fc.boolean(), { minLength: 12, maxLength: 12 });
    await fc.assert(
      fc.asyncProperty(word, flags, async (name, upper) => {
        const query = [...name].map((c, i) => (upper[i] ? c.toUpperCase() : c)).join("");
        expect(await found([name], query)).toContain(name);
      }),
      { numRuns: 60 },
    );
  });

  it("R3: property, the exact name of any identifier comes out first", async () => {
    const name = fc.stringMatching(/^[A-Za-z][A-Za-z0-9_]{0,30}$/);
    await fc.assert(
      fc.asyncProperty(name, async (wanted) => {
        const results = await found([`${wanted}Extra`, `x_${wanted}`, wanted], wanted);
        expect(results[0]).toBe(wanted);
      }),
      { numRuns: 100 },
    );
  });

  it("R2: property, hostile queries never throw", async () => {
    const built = await index(["constructor", "__proto__", "toString", "cañón", "a.b"]);
    const hostile = fc.oneof(
      fc.string({ unit: "binary", maxLength: 200 }),
      fc.constantFrom(
        "",
        " ",
        "__proto__",
        "constructor",
        ".*(",
        "a".repeat(5000),
        "👩‍👩‍👧 🚀",
        "́́",
      ),
    );
    await fc.assert(
      fc.asyncProperty(hostile, async (query) => {
        expect(Array.isArray(built.search(query))).toBe(true);
      }),
      { numRuns: 300 },
    );
  });

  it("R2: prototype names are found, and combined accents equal composed ones", async () => {
    const names = ["constructor", "__proto__", "cañón"];
    expect(await found(names, "constructor")).toEqual(["constructor"]);
    expect((await found(names, "__proto__"))[0]).toBe("__proto__");
    expect(await found(names, "cañón".normalize("NFD"))).toEqual(["cañón"]);
  });

  it("R3: 50 equal names all come out, each with its path", async () => {
    const built = await index(Array.from({ length: 50 }, () => "init"));
    const results = built.search("init");
    expect(new Set(results.map((item) => item.path)).size).toBe(50);
  });

  it("R2: endpoints and modules with hostile names are documents too", () => {
    const documents = searchDocuments({
      modules: [{ id: "m", path: "__proto__/constructor.ts" }],
      symbols: [],
      endpoints: [{ method: "GET", path: "/a/:id", at: { path: "x.ts" }, handlerId: null }],
    } as never);
    expect(documents.map((item) => item.name)).toEqual(["constructor.ts", "GET /a/:id"]);
  });
});
