// Importar el motor no puede costar el analizador de Markdown: la web lo carga aunque no lo use.
import { expect, it, vi } from "vitest";

const built = vi.hoisted(() => ({ count: 0 }));

vi.mock("markdown-it", async (importOriginal) => {
  const actual = await importOriginal<typeof import("markdown-it")>();
  const counted = new Proxy(actual.default, {
    construct(target, args, newTarget) {
      built.count += 1;
      return Reflect.construct(target, args, newTarget);
    },
  });
  return { default: counted };
});

it("el analizador se crea la primera vez que se une un README, y solo esa", async () => {
  const { mergeReadme } = await import("../src");
  expect(built.count).toBe(0);
  mergeReadme("# a\n", []);
  mergeReadme("# b\n", []);
  expect(built.count).toBe(1);
});
