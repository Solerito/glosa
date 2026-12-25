// R11, R3 y R9: formas corrientes de `__all__`, de `self.x` y de `raise`.
import { describe, expect, it } from "vitest";
import { extract, find } from "./adapter-helpers";

const exported = async (source: string) =>
  (await extract(source, "a.py")).module.exports.map((entry) => entry.name);

describe("R11: `__all__`", () => {
  it("R11: una tupla sin paréntesis es una tupla de cadenas", async () => {
    const source = '__all__ = "a", "_b"\ndef a(): pass\ndef _b(): pass\ndef c(): pass\n';
    expect(await exported(source)).toEqual(["a", "_b"]);
  });

  it("R11: si un `for` lo amplía no se entiende, y sale lo público", async () => {
    const source = "__all__ = []\nfor n in NAMES:\n    __all__.append(n)\ndef a(): pass\n";
    expect(await exported(source)).toContain("a");
  });
});

it("R3: el tipo de `self.x: T` no se pierde porque otra asignación esté menos sangrada", async () => {
  const source =
    "class A:\n    def __init__(self, c):\n        if c:\n            self.x: int = 1\n        self.x = None\n";
  expect(find(await extract(source, "a.py"), "A.x").valueType?.text).toBe("int");
});

it("R9: un `raise` entre paréntesis dice qué lanza", async () => {
  const source = 'def f():\n    raise (\n        ValueError("x")\n    )\n';
  const thrown = find(await extract(source, "a.py"), "f").callable?.throws;
  expect(thrown?.map((each) => each.type)).toEqual(["ValueError"]);
});
