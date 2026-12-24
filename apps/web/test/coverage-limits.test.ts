import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { type ModuleRow, percentOf, sortModules } from "../src/project/coverage";

const counts = fc
  .integer({ min: 1, max: 200_000 })
  .chain((total) => fc.tuple(fc.integer({ min: 0, max: total }), fc.constant(total)));

describe("coverage limits", () => {
  it("R9: property, 100 only when nothing is missing and 0 only when there is nothing", async () => {
    await fc.assert(
      fc.property(counts, ([documented, total]) => {
        const percent = percentOf(documented, total) as number;
        expect(percent === 100).toBe(documented === total);
        expect(percent === 0).toBe(documented === 0);
      }),
      { numRuns: 2000 },
    );
    expect(percentOf(0, 0)).toBeNull();
  });

  it("R7: property, the order does not depend on the order the rows arrive in", async () => {
    const rows = fc.uniqueArray(
      fc.record({
        path: fc.string(),
        documented: fc.nat(5),
        total: fc.integer({ min: 5, max: 9 }),
      }),
      { selector: (row) => row.path, maxLength: 30 },
    );
    await fc.assert(
      fc.property(
        rows,
        fc.constantFrom("path", "percent"),
        fc.boolean(),
        (list, key, descending) => {
          const full = list.map((row) => ({ ...row, percent: 0 }) as ModuleRow);
          const sort = { key: key as "path" | "percent", descending };
          expect(sortModules([...full].reverse(), sort)).toEqual(sortModules(full, sort));
        },
      ),
    );
  });
});
