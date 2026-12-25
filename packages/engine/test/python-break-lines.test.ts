// La `\` de fin de línea es Python corriente: no es un parámetro, un decorador ni un tipo.
import { describe, expect, it } from "vitest";
import { extract, find, names } from "./adapter-helpers";

describe("líneas seguidas con `\\`", () => {
  it("R7: no salen como parámetros", async () => {
    const result = await extract("def f(a, \\\n      b):\n    pass\n", "a.py");
    expect(find(result, "f").callable?.parameters.map((param) => param.name)).toEqual(["a", "b"]);
  });

  it("R7: con CRLF tampoco", async () => {
    const result = await extract("def f(a, \\\r\n      b):\r\n    pass\r\n", "a.py");
    expect(find(result, "f").callable?.parameters.map((param) => param.name)).toEqual(["a", "b"]);
  });

  it("R6: el decorador va como está escrito", async () => {
    const result = await extract("@ \\\n  deco\ndef f():\n    pass\n", "a.py");
    expect(find(result, "f").decorators).toEqual(["deco"]);
  });

  it("R9: `raise \\` dice qué lanza", async () => {
    const result = await extract("def f():\n    raise \\\n        ValueError()\n", "a.py");
    expect(find(result, "f").callable?.throws.map((thrown) => thrown.type)).toEqual(["ValueError"]);
  });

  it('R4: lo de `if __name__ == \\ "__main__"` no es del módulo', async () => {
    const source = 'if __name__ == \\\n        "__main__":\n    args = 1\n';
    expect(names(await extract(source, "a.py"))).toEqual([]);
  });
});
