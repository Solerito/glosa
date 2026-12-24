import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { isOwner, isRef, isRepo, parseRepoAddress } from "../src/input/github";

const repo = (ref: string | null = null) => ({ owner: "o", repo: "r", ref });

describe("parseRepoAddress", () => {
  it.each([
    "https://github.com/o/r",
    "github.com/o/r",
    "www.github.com/o/r",
    "https://www.github.com/o/r.git",
    "https://GitHub.com/o/r/",
    "https://github.com/o/r?tab=readme#top",
    "git@github.com:o/r.git",
    "o/r",
    "  o/r  ",
  ])("accepts %s", (address) => {
    expect(parseRepoAddress(address)).toEqual(repo());
  });

  it.each([
    ["https://github.com/o/r/tree/main", "main"],
    ["https://github.com/o/r/tree/feature/login", "feature/login"],
    ["https://github.com/o/r/blob/dev/src/a.ts", "dev"],
    ["https://github.com/o/r/commit/0a1b2c3d", "0a1b2c3d"],
    ["github.com/o/r/tree/a%23b", "a#b"],
    ["https://github.com/o/r/tree/main/.github", "main"],
    ["https://github.com/o/r/tree/main/src/app/%5Bid%5D", "main/src/app"],
    ["https://github.com/o/r/tree/main/My%20Folder", "main"],
    ["https://github.com/o/r/tree/main/%zz", "main"],
    ["https://github.com/o/r/tree/main/../x", "main"],
  ])("reads the ref of %s", (address, ref) => {
    expect(parseRepoAddress(address)).toEqual(repo(ref));
  });

  it.each([
    "",
    "r",
    "https://github.com/o",
    "https://github.com.evil.com/o/r",
    "github.com.evil.com/o/r",
    "https://github.com@evil.com/o/r",
    "https://evil@github.com/o/r",
    "https://github.com:80/o/r",
    "http://127.0.0.1/o/r",
    "http://github.com/o/r",
    "https://gitlab.com/o/r",
    "o/r/tree/main",
    "https://github.com/o/..",
    "https://github.com/%2e%2e/r",
    "https://github.com/o/r/issues/1",
    "https://github.com/o/r/tree",
    "https://github.com/o/r/tree/../x",
    "https://github.com/o/r/tree/%2e%2e",
    "https://github.com/o/r/commit/main",
    "https://github.com//o/r",
  ])("rejects %s", (address) => {
    expect(parseRepoAddress(address)).toBeNull();
  });

  it("never returns parts that the server would reject", async () => {
    const pieces = fc.oneof(
      fc.constantFrom("main", "a", "x.y", ".github", "..", ".", "%2e", "%2e%2e", "%2f", "%20"),
      fc.constantFrom("%5B", "%00", "%", "@{", "@", ":", " ", ".git", ".lock", "?", "#", "\\"),
      fc.string({ unit: "binary", maxLength: 4 }),
    );
    const segment = fc.array(pieces, { minLength: 1, maxLength: 3 }).map((list) => list.join(""));
    let withRef = 0;
    await fc.assert(
      fc.property(
        fc.constantFrom("", "github.com/o/", "github.com/o/r/tree/", "github.com/o/r/blob/"),
        fc.array(segment, { maxLength: 5 }),
        (start, segments) => {
          const found = parseRepoAddress(start + segments.join("/"));
          if (!found) return;
          expect(isOwner(found.owner)).toBe(true);
          expect(isRepo(found.repo)).toBe(true);
          if (found.ref === null) return;
          withRef += 1;
          expect(isRef(found.ref)).toBe(true);
        },
      ),
      { numRuns: 2000 },
    );
    // Que no pase por rechazarlo todo.
    expect(withRef).toBeGreaterThan(100);
  });
});

describe("isRef", () => {
  it.each(["main", "feature/login", "v1.0", "a-b_c", "ñ", "50%"])("accepts %s", (ref) => {
    expect(isRef(ref)).toBe(true);
  });

  it.each([
    "",
    "@",
    "a..b",
    "a b",
    "a\tb",
    "a\u0000",
    "a~1",
    "a^",
    "a:b",
    "a?",
    "a*",
    "a[",
    "a\\b",
    "a@{1}",
    "/a",
    "a/",
    "a//b",
    "a.",
    ".a",
    "a/.b",
    "a.lock",
    "a.lock/b",
    "a\ud800",
    "x".repeat(256),
  ])("rejects %j", (ref) => {
    expect(isRef(ref)).toBe(false);
  });
});
