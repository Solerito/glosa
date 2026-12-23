import { describe, expect, it } from "vitest";
import { createCodeParser } from "../src";
import { nodeHost } from "./node-host";

const parser = createCodeParser(nodeHost);

const parse = (grammar: string, source: string) =>
  parser.parse(
    { source, grammar, timeLimitMs: 2000, signal: { aborted: false }, now: () => 0 },
    (tree) => tree.rootNode.hasError,
  );

describe("código hostil", () => {
  // Con la pila de serie de 64 KiB, se desborda a partir de unos 4 KB.
  it.each(["typescript", "tsx", "javascript", "csharp"])(
    "5 KB de `;!` en %s dan un árbol con errores y el siguiente archivo se analiza",
    async (grammar) => {
      await expect(parse(grammar, ";!".repeat(2500))).resolves.toEqual({
        status: "parsed",
        value: true,
      });
      await expect(parse("python", "a = 1")).resolves.toEqual({ status: "parsed", value: false });
    },
  );
});
