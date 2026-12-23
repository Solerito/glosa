import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SCRIPT = fileURLToPath(new URL("./child-engine.mjs", import.meta.url));

function run(args: string[], flags: string[] = []): unknown {
  const child = spawnSync(process.execPath, [...flags, SCRIPT, ...args], {
    encoding: "utf8",
    timeout: 20_000,
  });
  expect({ signal: child.signal, status: child.status, stderr: child.stderr }).toMatchObject({
    signal: null,
    status: 0,
  });
  return JSON.parse(child.stdout);
}

describe("en un proceso aparte", () => {
  // Con la pila de serie: a partir de 2034 pisaba datos y salía `parsed`, y con 2050 se colgaba.
  it("de 2034 a 2050 `;!` en javascript ni se cuelga ni estropea los demás análisis", () => {
    expect(run(["sizes", "main"])).toEqual({ wrong: [] });
  }, 30_000);

  it.each([
    ["el hilo principal", "main", ["--stack-size=200"]],
    ["un worker", "worker", []],
  ])(
    "si se agota la pila de JavaScript en %s, da `crashed`",
    (_where, where, flags) => {
      expect(run(["range", where], flags)).toEqual({
        status: "crashed",
        cause: "RangeError",
        next: "RuntimeCrashedError",
      });
    },
    30_000,
  );
});
