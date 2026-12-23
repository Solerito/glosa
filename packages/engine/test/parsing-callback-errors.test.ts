// En archivo aparte: un fallo aquí deja inservible el runtime, que es global al módulo.
import { describe, expect, it } from "vitest";
import { createCodeParser, type ParseRequest } from "../src";
import { nodeHost, readFixture } from "./node-host";

const parser = createCodeParser(nodeHost);
const request: ParseRequest = {
  source: readFixture("ts-basic/cart.ts").repeat(200),
  grammar: "typescript",
  timeLimitMs: 2000,
  signal: { aborted: false },
  now: () => 0,
};

describe("errores dentro del aviso de progreso", () => {
  it("un reloj que lanza a mitad, repetido, no estropea los análisis siguientes", async () => {
    for (let i = 0; i < 100; i++) {
      let reads = 0;
      const now = () => {
        // La primera lectura es la de inicio; la siguiente ya llega desde dentro del wasm.
        if (reads++ > 0) throw new Error("reloj");
        return 0;
      };
      await expect(parser.parse({ ...request, now }, () => true)).rejects.toThrow("reloj");
    }
    await expect(
      parser.parse({ ...request, source: "let a = 1;" }, (tree) => tree.rootNode.hasError),
    ).resolves.toEqual({ status: "parsed", value: false });
  });
});
