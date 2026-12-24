import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  braceLanes,
  bracePath,
  isValidRange,
  orderNotes,
  placeInMargin,
  placeNotes,
} from "../src/components/place-notes";

const boxes = fc.array(
  fc.record({
    anchor: fc.integer({ min: -100, max: 8000 }),
    height: fc.integer({ min: 0, max: 900 }),
  }),
  { maxLength: 40 },
);
const gaps = fc.integer({ min: 0, max: 40 });
const EPSILON = 1e-6;

describe("placeNotes", () => {
  it("never overlaps, keeps the order and stays inside the block", async () => {
    await fc.assert(
      fc.property(boxes, gaps, (notes, gap) => {
        const tops = placeNotes(notes, gap);
        expect(tops).toHaveLength(notes.length);
        tops.forEach((top, i) => {
          expect(top).toBeGreaterThanOrEqual(0);
          const previous = tops[i - 1];
          const before = notes[i - 1];
          if (previous === undefined || !before) return;
          expect(top - previous).toBeGreaterThanOrEqual(before.height + gap - EPSILON);
        });
      }),
    );
  });

  it("leaves every note at its anchor when none of them collide", async () => {
    await fc.assert(
      fc.property(boxes, gaps, fc.integer({ min: 0, max: 50 }), (notes, gap, space) => {
        let next = 0;
        const apart = notes.map(({ height }) => {
          const anchor = next;
          next += height + gap + space;
          return { anchor, height };
        });
        expect(placeNotes(apart, gap)).toEqual(apart.map(({ anchor }) => anchor));
      }),
    );
  });

  it("is as close to the anchors as any other valid placement", async () => {
    const cost = (tops: number[], notes: { anchor: number }[]) =>
      tops.reduce((sum, top, i) => sum + (top - (notes[i]?.anchor ?? 0)) ** 2, 0);

    await fc.assert(
      fc.property(boxes, gaps, fc.array(fc.nat(30), { maxLength: 40 }), (notes, gap, extra) => {
        let next = 0;
        const other = notes.map(({ height }, i) => {
          const top = next + (extra[i] ?? 0);
          next = top + height + gap;
          return top;
        });
        expect(cost(placeNotes(notes, gap), notes)).toBeLessThanOrEqual(cost(other, notes) + 1e-3);
      }),
    );
  });

  it("R9: holds with fractional sizes, anchors far above and hundreds of notes", async () => {
    const size = (max: number) => fc.double({ min: 0, max, noNaN: true });
    const fractional = fc.array(
      fc.record({
        anchor: fc.double({ min: -5000, max: 500, noNaN: true }),
        height: fc.oneof(fc.constant(0), size(300)),
      }),
      { maxLength: 300, size: "max" },
    );

    await fc.assert(
      fc.property(fractional, size(40), (notes, gap) => {
        const tops = placeNotes(notes, gap);
        expect(tops).toHaveLength(notes.length);
        tops.forEach((top, i) => {
          expect(top).toBeGreaterThanOrEqual(0);
          if (i === 0) return;
          const lowest = (tops[i - 1] ?? 0) + (notes[i - 1]?.height ?? 0) + gap;
          expect(top).toBeGreaterThanOrEqual(lowest - EPSILON);
        });
      }),
    );
  });

  it("shares the space between two notes that want the same place", () => {
    const note = { anchor: 100, height: 40 };

    expect(placeNotes([note, note], 10)).toEqual([75, 125]);
  });
});

describe("placeInMargin", () => {
  const LINE = 24;
  const CENTER = 12;
  const GAP = 24;

  /** Cajas en el orden de lectura, por la última línea, como las pasa el componente. */
  const boxesOf = (ranges: [number, number][]) =>
    ranges.map(([from, to]) => {
      const tip = ((from - 1 + to) / 2) * LINE;
      return { tip, anchor: tip - CENTER, height: 72 };
    });

  it.each([
    [
      "un rango dentro de otro",
      [
        [70, 72],
        [1, 80],
      ],
    ],
    [
      "uno que contiene tres pasos",
      [
        [4, 8],
        [10, 15],
        [27, 35],
        [1, 36],
      ],
    ],
  ] as [string, [number, number][]][])("R9: puts every note at its tip: %s", (_, ranges) => {
    const notes = boxesOf(ranges);

    expect(placeInMargin(notes, GAP)).toEqual(notes.map(({ anchor }) => anchor));
  });

  it("R9: follows the tips, never overlaps and stays under the floor", async () => {
    const many = fc.array(
      fc.record({ tip: fc.nat(4000), height: fc.integer({ min: 0, max: 400 }) }),
      { maxLength: 40 },
    );

    await fc.assert(
      fc.property(many, gaps, fc.nat(40), (raw, gap, floor) => {
        const notes = raw.map(({ tip, height }) => ({ tip, height, anchor: tip - CENTER }));
        const tops = placeInMargin(notes, gap, floor);
        const placed = notes
          .map((note, index) => ({ ...note, top: tops[index] ?? Number.NaN }))
          .sort((a, b) => a.tip - b.tip);
        placed.forEach(({ top }, i) => {
          expect(top).toBeGreaterThanOrEqual(floor - EPSILON);
          const previous = placed[i - 1];
          if (!previous) return;
          expect(top).toBeGreaterThanOrEqual(previous.top + previous.height + gap - EPSILON);
        });
      }),
    );
  });
});

describe("orderNotes", () => {
  const range = (startLine: number, endLine: number) => ({ startLine, endLine });

  it("follows the last line and leaves the ones without brace at the end", () => {
    const notes = [range(9, 3), range(4, 8), range(5, 6), range(1, 1), range(2, 90)];

    const ordered = orderNotes(notes, 1, 10);

    expect(ordered.map(({ note }) => note)).toEqual([
      range(1, 1),
      range(5, 6),
      range(4, 8),
      range(9, 3),
      range(2, 90),
    ]);
    expect(ordered.map(({ valid }) => valid)).toEqual([true, true, true, false, false]);
  });

  it.each([
    [range(21, 26), true],
    [range(20, 22), false],
    [range(21, 27), false],
    [range(23, 22), false],
    [range(21.5, 22), false],
  ])("validates %j against lines 21 to 26", (note, valid) => {
    expect(isValidRange(note, 21, 6)).toBe(valid);
  });
});

describe("braces", () => {
  it("does not draw overlapping ranges in the same lane while there is room", () => {
    const ranges = [
      { startLine: 1, endLine: 9 },
      { startLine: 2, endLine: 3 },
      { startLine: 2, endLine: 3 },
      { startLine: 10, endLine: 11 },
    ];

    expect(braceLanes(ranges)).toEqual([0, 1, 2, 0]);
  });

  it.each([18, 24, 7194])("draws a finite path %i px tall", (height) => {
    const path = bracePath(3, 3 + height, 10, 500, 56);

    expect(path).not.toMatch(/NaN|Infinity/);
    expect(path.startsWith("M2 3Q10 3 ")).toBe(true);
    expect(path.endsWith(" 54 500")).toBe(true);
  });
});
