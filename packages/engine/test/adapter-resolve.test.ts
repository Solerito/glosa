// R12 a R16 de la 1.4: a qué archivo apunta un import, con la tabla de texto, archivos y resultado.
import { describe, expect, it } from "vitest";
import type { ProjectIndex } from "../src";
import { MB } from "./adapter-hostile";
import { type Configs, indexOf, resolved } from "./resolve-helpers";

describe("R12: rutas relativas", () => {
  it.each<[string, string, string[], string]>([
    ["./a", "b.ts", ["a.ts"], "a.ts"],
    ["./a.ts", "b.ts", ["a.ts"], "a.ts"],
    ["../a", "src/b.ts", ["a.ts"], "a.ts"],
    ["./x/../a", "src/b.ts", ["src/a.ts"], "src/a.ts"],
    ["./a", "b.ts", ["a.js", "a.tsx", "a.d.ts"], "a.tsx"],
    ["./a", "b.ts", ["a.d.ts", "a.cjs"], "a.cjs"],
    ["./a", "b.ts", ["a.d.ts"], "a.d.ts"],
    ["./a.service", "b.ts", ["a.service.ts"], "a.service.ts"],
    ["./a.js", "b.ts", ["a.ts", "a.js"], "a.ts"],
    ["./a.js", "b.ts", ["a.tsx"], "a.tsx"],
    ["./a.js", "b.ts", ["a.js", "a.d.ts"], "a.js"],
    ["./a.js", "b.ts", ["a.d.ts"], "a.d.ts"],
    ["./a.jsx", "b.ts", ["a.tsx"], "a.tsx"],
    ["./a.mjs", "b.ts", ["a.mts"], "a.mts"],
    ["./a.cjs", "b.ts", ["a.cts"], "a.cts"],
    ["./utils", "b.ts", ["utils.ts", "utils/index.ts"], "utils.ts"],
    ["./utils/", "b.ts", ["utils.ts", "utils/index.ts"], "utils/index.ts"],
    ["./utils", "b.ts", ["utils/index.d.ts", "utils/index.js"], "utils/index.js"],
    [".", "src/b.ts", ["src/index.ts", "src.ts"], "src/index.ts"],
    ["..", "src/x/b.ts", ["src/index.ts", "src.ts"], "src/index.ts"],
    ["./", "b.ts", ["index.ts"], "index.ts"],
    ["./a?raw", "b.ts", ["a.ts"], "a.ts"],
    ["./a.css?inline", "b.ts", ["a.css"], "a.css"],
    ["./datos", "b.js", ["datos.json"], "datos.json"],
    ["../../a", "src/b.ts", ["a.ts"], "no"],
    ["./A", "b.ts", ["a.ts"], "no"],
    ["./a", "b.ts", [], "no"],
    ["/a", "b.ts", ["a.ts"], "no"],
    ["", "b.ts", ["b.ts"], "no"],
  ])("%s desde %s con %j es %s", (specifier, from, files, expected) => {
    expect(resolved(specifier, from, indexOf(files))).toBe(expected);
  });

  it("una carpeta, por su package.json antes que por su index", () => {
    const files = ["lib/index.ts", "lib/main.ts"];
    const configs = { "lib/package.json": { main: "./main.js" } };
    expect(resolved("./lib", "a.ts", indexOf(files, configs))).toBe("lib/main.ts");
    expect(resolved("./lib", "a.ts", indexOf(files, { "lib/package.json": {} }))).toBe(
      "lib/index.ts",
    );
    // Un `main` que apunta a su propia carpeta no da vueltas.
    expect(resolved("./lib", "a.ts", indexOf(files, { "lib/package.json": { main: "." } }))).toBe(
      "lib/index.ts",
    );
  });
});

describe("R13: alias", () => {
  const paths = (map: object, baseUrl?: string) => ({ compilerOptions: { baseUrl, paths: map } });

  it.each<[string, string, string[], Configs, string]>([
    [
      "@/a",
      "src/b.ts",
      ["src/a.ts"],
      { "tsconfig.json": paths({ "@/*": ["./src/*"] }) },
      "src/a.ts",
    ],
    [
      "@/a",
      "b.js",
      ["src/a.js"],
      { "jsconfig.json": paths({ "@/*": ["src/*"] }, ".") },
      "src/a.js",
    ],
    ["~a", "b.ts", ["src/a.ts"], { "tsconfig.json": paths({ "~a": ["src/a.ts"] }) }, "src/a.ts"],
    ["x/a", "b.ts", ["src/x/a.ts"], { "tsconfig.json": paths({}, "src") }, "src/x/a.ts"],
    [
      "@/a",
      "b.ts",
      ["lib/a.ts"],
      { "tsconfig.json": paths({ "@/*": ["src/*", "lib/*"] }) },
      "lib/a.ts",
    ],
    [
      "@/a",
      "b.ts",
      ["src/a.ts"],
      { "tsconfig.json": paths({ "@/*": ["./*"] }, "src") },
      "src/a.ts",
    ],
    [
      "@/ui/a",
      "b.ts",
      ["src/ui/a.ts", "ui/a.ts"],
      { "tsconfig.json": paths({ "@/*": ["src/*"], "@/ui/*": ["ui/*"] }) },
      "ui/a.ts",
    ],
    [
      "@/a",
      "app/b.ts",
      ["src/a.ts", "app/src/a.ts"],
      {
        "tsconfig.json": paths({ "@/*": ["src/*"] }),
        "app/tsconfig.json": paths({ "@/*": ["src/*"] }),
      },
      "app/src/a.ts",
    ],
    [
      "@/a",
      "app/b.ts",
      ["src/a.ts"],
      {
        "tsconfig.json": paths({ "@/*": ["src/*"] }),
        "app/tsconfig.json": paths({ "@/*": ["nada/*"] }),
      },
      "src/a.ts",
    ],
    [
      "@/a",
      "b.ts",
      ["src/a.ts"],
      {
        "tsconfig.json": { references: [{ path: "./tsconfig.app.json" }] },
        "tsconfig.app.json": paths({ "@/*": ["./src/*"] }),
      },
      "src/a.ts",
    ],
    [
      "@/a",
      "b.ts",
      ["1/a.ts", "2/a.ts", "3/a.ts"],
      {
        "tsconfig.a.json": paths({ "@/*": ["3/*"] }),
        "jsconfig.json": paths({ "@/*": ["2/*"] }),
        "tsconfig.json": paths({ "@/*": ["1/*"] }),
      },
      "1/a.ts",
    ],
    ["react", "b.ts", [], { "tsconfig.json": paths({ "*": ["src/*"] }) }, "externo react"],
    [
      "react",
      "b.ts",
      ["src/react.ts"],
      { "tsconfig.json": paths({ "*": ["src/*"] }) },
      "src/react.ts",
    ],
    ["react", "b.ts", [], { "tsconfig.json": paths({}, "src") }, "externo react"],
    [
      "react",
      "b.ts",
      [],
      { "tsconfig.json": paths({ react: ["./node_modules/@types/react"] }) },
      "externo react",
    ],
    ["@/../../a", "b.ts", ["a.ts"], { "tsconfig.json": paths({ "@/*": ["src/*"] }) }, "no"],
    [
      "@/a.css",
      "b.ts",
      ["src/a.css"],
      { "tsconfig.json": paths({ "@/*": ["src/*"] }) },
      "src/a.css",
    ],
    // A una carpeta de salida, primero su fuente, esté o no la compilada.
    ...[
      ["packages/ui/src/index.ts"],
      ["packages/ui/src/index.ts", "packages/ui/dist/index.js"],
    ].map((files): [string, string, string[], Configs, string] => [
      "@s/ui",
      "b.ts",
      files,
      { "tsconfig.json": paths({ "@s/ui": ["./packages/ui/dist"] }) },
      "packages/ui/src/index.ts",
    ]),
    [
      "@s/ui/button",
      "apps/web/b.ts",
      ["libs/ui/src/button.tsx", "libs/ui/dist/button.js", "libs/ui/src/index.ts"],
      { "apps/web/tsconfig.json": paths({ "@s/ui/*": ["../../libs/ui/dist/*"] }) },
      "libs/ui/src/button.tsx",
    ],
    [
      "@s/ui/otro",
      "b.ts",
      ["ui/src/index.ts"],
      { "tsconfig.json": paths({ "@s/ui/*": ["ui/dist/*"] }) },
      "no",
    ],
    [
      "@s/lib",
      "b.ts",
      ["packages/lib/src/index.ts"],
      { "tsconfig.json": paths({ "@s/lib": ["packages/lib/dist/index.d.ts"] }) },
      "packages/lib/src/index.ts",
    ],
    // Un `lib` o un `types` escritos a mano son código, aunque en `src` haya otro igual.
    [
      "lib/api",
      "pages/b.js",
      ["lib/api.js", "src/api.js"],
      { "jsconfig.json": paths({}, ".") },
      "lib/api.js",
    ],
    [
      "@/lib/utils",
      "app/b.js",
      ["lib/utils.js", "src/utils.js"],
      { "jsconfig.json": paths({ "@/*": ["./*"] }) },
      "lib/utils.js",
    ],
    [
      "@/types/user",
      "app/b.ts",
      ["types/user.d.ts", "src/user.ts"],
      { "tsconfig.json": paths({ "@/*": ["./*"] }) },
      "types/user.d.ts",
    ],
    ["@/types", "b.ts", ["src/index.ts"], { "tsconfig.json": paths({ "@/*": ["./*"] }) }, "no"],
    // Lo que no se analiza espera a los demás destinos, a los demás tsconfig y a los paquetes.
    [
      "@s/ui",
      "b.ts",
      ["ui/dist/index.js", "ui/main.ts"],
      { "tsconfig.json": paths({ "@s/ui": ["ui/dist", "ui/main"] }) },
      "ui/main.ts",
    ],
    [
      "@s/ui",
      "b.ts",
      ["ui/dist/index.js", "ui/index.ts"],
      { "tsconfig.json": paths({ "@s/ui": ["ui/dist"] }), "ui/package.json": { name: "@s/ui" } },
      "ui/index.ts",
    ],
    [
      "@s/ui",
      "b.ts",
      ["ui/dist/index.js"],
      { "tsconfig.json": paths({ "@s/ui": ["ui/dist"] }) },
      "ui/dist/index.js",
    ],
    // `src/lib` es una carpeta como otra.
    [
      "@/lib/a",
      "b.ts",
      ["src/lib/a.ts", "src/src/a.ts"],
      { "tsconfig.json": paths({ "@/*": ["src/*"] }) },
      "src/lib/a.ts",
    ],
    // Una carpeta con `package.json`, como en R12.
    [
      "@s/ui",
      "b.ts",
      ["ui/src/main.ts", "ui/index.ts"],
      {
        "tsconfig.json": paths({ "@s/*": ["./*"] }),
        "ui/package.json": { main: "dist/main.js" },
      },
      "ui/src/main.ts",
    ],
  ])("%s desde %s con %j y %j es %s", (specifier, from, files, configs, expected) => {
    expect(resolved(specifier, from, indexOf(files, configs))).toBe(expected);
  });

  it("con comentarios, comas finales y BOM", () => {
    const text = `\uFEFF{
  // la raíz "src"
  "compilerOptions": {
    "paths": { "@/*": ["./src/*", /* otra */ "./http://x/*",], },
  },
}`;
    expect(resolved("@/a", "b.ts", indexOf(["src/a.ts"], { "tsconfig.json": text }))).toBe(
      "src/a.ts",
    );
  });

  it("extends: hereda, tapa y las rutas son de quien las escribe", () => {
    const base = { compilerOptions: { paths: { "@/*": ["./src/*"] } } };
    const files = ["config/src/a.ts", "app/a.ts"];
    const of = (tsconfig: object, extra: Configs = {}) =>
      resolved(
        "@/a",
        "app/b.ts",
        indexOf(files, { "config/base.json": base, "app/tsconfig.json": tsconfig, ...extra }),
      );
    expect(of({ extends: "../config/base.json" })).toBe("config/src/a.ts");
    expect(of({ extends: "../config/base" })).toBe("config/src/a.ts");
    expect(of({ extends: ["../config/base.json"] })).toBe("config/src/a.ts");
    expect(of({ extends: "../config/base.json", ...paths({ "@/*": ["./*"] }) })).toBe("app/a.ts");
    expect(
      of({ extends: "@x/config/base.json" }, { "config/package.json": { name: "@x/config" } }),
    ).toBe("config/src/a.ts");
    expect(of({ extends: "falta" })).toBe("no");
  });
});

describe("R14: paquetes del propio proyecto", () => {
  it.each<[string, object, string[], string]>([
    ["ui", { main: "./main.js" }, ["main.ts"], "main.ts"],
    ["ui", {}, ["index.ts"], "index.ts"],
    ["ui", { module: "m.js", main: "n.js" }, ["m.js", "n.js"], "m.js"],
    ["ui", { types: "t.d.ts" }, ["t.d.ts", "index.ts"], "t.d.ts"],
    ["ui", { main: "dist/index.js" }, ["src/index.ts"], "src/index.ts"],
    ["ui", { main: "dist/index.js" }, ["src/index.ts", "dist/index.js"], "src/index.ts"],
    ["ui", { main: "dist/index.js" }, ["src/otro.ts", "dist/index.js"], "dist/index.js"],
    ["ui", { main: "dist/otro.js" }, ["src/index.ts"], "no"],
    ["ui", { main: "dist/util.mjs" }, ["src/util.ts"], "src/util.ts"],
    ["ui", { main: "dist/util.mjs" }, ["src/util.mts", "src/util.ts"], "src/util.mts"],
    ["ui", { main: "dist/util.cjs" }, ["src/util.tsx"], "src/util.tsx"],
    ["ui", { types: "dist/util.d.mts" }, ["src/util.ts"], "src/util.ts"],
    ["ui", { main: "dist/esm/util.js" }, ["src/index.ts", "src/util.ts"], "src/util.ts"],
    ["ui", { main: "dist/src/util.js" }, ["src/util.ts"], "src/util.ts"],
    ["ui", { main: "dist/server" }, ["src/index.ts", "src/server/index.ts"], "src/server/index.ts"],
    ["ui", { main: "dist/server" }, ["src/index.ts"], "no"],
    ["ui", { main: "dist" }, ["src/index.ts", "dist/index.js"], "src/index.ts"],
    // Lo que se analiza está escrito a mano, se llame como se llame su carpeta.
    ["ui", { main: "lib/index.js" }, ["src/index.ts", "lib/index.ts"], "lib/index.ts"],
    ["ui", { main: "./lib/index.js" }, ["src/index.js", "lib/index.js"], "lib/index.js"],
    ["ui/types/user", {}, ["src/user.ts", "types/user.d.ts"], "types/user.d.ts"],
    // Algo compilado que está pero no se analiza va detrás de todo lo demás.
    ["ui", { main: "./dist/index.js" }, ["index.ts", "dist/index.js"], "index.ts"],
    ["ui", { module: "dist/a.js", main: "m.js" }, ["m.ts", "dist/a.js"], "m.ts"],
    ["ui", { module: "dist/a.js", main: "dist/b.js" }, ["dist/b.js", "dist/a.js"], "dist/a.js"],
    ["ui/x", { exports: { "./x": "./dist/x.js" } }, ["x.ts", "dist/x.js"], "x.ts"],
    ["ui/a.css", { exports: { "./*": "./dist/*" } }, ["dist/a.css"], "dist/a.css"],
    ["ui/dist/x.js", {}, ["src/x.ts", "dist/x.js"], "src/x.ts"],
    ["ui", { main: "dist/esm/index.js" }, ["src/index.ts"], "src/index.ts"],
    ["ui", { types: "dist/index.d.ts" }, ["src/index.ts"], "src/index.ts"],
    ["ui", { exports: "./a.js" }, ["a.ts"], "a.ts"],
    ["ui", { exports: { ".": "./a.js" } }, ["a.ts"], "a.ts"],
    ["ui", { exports: { types: "./t.d.ts", default: "./a.js" } }, ["a.ts", "t.d.ts"], "a.ts"],
    [
      "ui",
      { exports: { ".": { node: { import: "./n.mjs" }, default: "./a.js" } } },
      ["a.ts", "n.mts"],
      "n.mts",
    ],
    [
      "ui/button",
      { exports: { "./button": "./src/button.tsx" } },
      ["src/button.tsx"],
      "src/button.tsx",
    ],
    ["ui/x/button", { exports: { "./x/*": "./src/*.ts" } }, ["src/button.ts"], "src/button.ts"],
    ["ui/a/b.js", { exports: { "./*.js": "./src/*.ts" } }, ["src/a/b.ts"], "src/a/b.ts"],
    [
      "ui/x/b",
      { exports: { "./*": "./1/*.ts", "./x/*": "./2/*.ts" } },
      ["1/x/b.ts", "2/b.ts"],
      "2/b.ts",
    ],
    ["ui/button", {}, ["button.ts"], "button.ts"],
    ["ui/button", { exports: { ".": "./a.js" } }, ["a.ts"], "no"],
    ["ui", { main: "../../fuera.js" }, [], "no"],
  ])("%s con %j y %j es %s", (specifier, manifest, files, expected) => {
    const configs = { "packages/ui/package.json": { name: "ui", ...manifest } };
    const index = indexOf(
      files.map((file) => `packages/ui/${file}`),
      configs,
    );
    const path = expected === "no" ? "no" : `packages/ui/${expected}`;
    expect(resolved(specifier, "apps/web/a.ts", index)).toBe(path);
  });

  it("dos paquetes con el mismo nombre: los dos", () => {
    const index = indexOf(["b/index.ts", "a/index.ts"], {
      "b/package.json": { name: "@x/ui" },
      "a/package.json": { name: "@x/ui" },
    });
    expect(resolved("@x/ui", "c.ts", index)).toBe("a/index.ts b/index.ts");
  });

  it("R14: en los `imports` con #, lo que no se analiza también va el último", () => {
    const of = (files: string[]) => {
      const imports = { "#a": { node: "./dist/a.js", default: "./a.js" } };
      const index = indexOf(files, { "package.json": { imports } });
      return resolved("#a", "z.ts", index);
    };
    expect(of(["dist/a.js", "a.ts"])).toBe("a.ts");
    expect(of(["dist/a.js"])).toBe("dist/a.js");
  });

  it("los `imports` que empiezan por #", () => {
    const imports = {
      "#a": "./src/a.js",
      "#b/*": { types: "./t/*.d.ts", default: "./src/b/*.js" },
      "#c": "lodash",
    };
    const index = indexOf(["app/src/a.ts", "app/src/b/x.ts"], { "app/package.json": { imports } });
    const of = (specifier: string) => resolved(specifier, "app/src/z.ts", index);
    expect([of("#a"), of("#b/x"), of("#c"), of("#d"), of("#b/y")]).toEqual([
      "app/src/a.ts",
      "app/src/b/x.ts",
      "externo lodash",
      "no",
      "no",
    ]);
  });
});

describe("R15 y R16: externos y no encontrados", () => {
  it.each([
    ["react", "externo react"],
    ["lodash/fp", "externo lodash"],
    ["@a/b", "externo @a/b"],
    ["@a/b/c", "externo @a/b"],
    ["react?x", "externo react"],
    ["fs", "externo null"],
    ["fs/promises", "externo null"],
    ["node:test", "externo null"],
    ["https://esm.sh/react", "externo null"],
    ["data:text/javascript,1", "externo null"],
    ["virtual:pwa", "externo null"],
    ["constructor", "externo constructor"],
    ["__proto__", "externo __proto__"],
    ["@/x", "no"],
    ["~/x", "no"],
    ["$lib/x", "no"],
    ["#x", "no"],
    ["@a", "no"],
  ])("%s es %s", (specifier, expected) => {
    expect(resolved(specifier, "a.ts", indexOf([]))).toBe(expected);
  });

  it("un alias que no lleva a nada no es un paquete", () => {
    const tsconfig = { compilerOptions: { paths: { "app/*": ["./src/*"] } } };
    const index = indexOf([], { "tsconfig.json": tsconfig });
    expect(resolved("app/x", "a.ts", index)).toBe("no");
  });

  it.each([
    ["@*", "@nestjs/common", "externo @nestjs/common"],
    ["@*", "@nestjs/common/x", "externo @nestjs/common"],
    ["@nest*", "@nestjs/common", "externo @nestjs/common"],
    ["@*", "@/x", "no"],
    ["@*", "@x", "no"],
    ["@nestjs/*", "@nestjs/common", "no"],
    ["@a/pre-*", "@a/pre-x", "no"],
  ])("R16: con el patrón %s, %s es %s", (pattern, specifier, expected) => {
    const tsconfig = { compilerOptions: { paths: { [pattern]: ["./src/*"] } } };
    expect(resolved(specifier, "a.ts", indexOf([], { "tsconfig.json": tsconfig }))).toBe(expected);
  });

  it("R16: el patrón `@*` sí lleva a lo que hay", () => {
    const tsconfig = { compilerOptions: { paths: { "@*": ["./src/*"] } } };
    const index = indexOf(["src/app/x.ts"], { "tsconfig.json": tsconfig });
    expect(resolved("@app/x", "a.ts", index)).toBe("src/app/x.ts");
  });
});

describe("R27: configuración rota u hostil", () => {
  it.each([
    "",
    "{",
    "null",
    "[]",
    "1",
    '"x"',
    "<<<<<<< HEAD",
    '{"compilerOptions":null,"name":1,"exports":1,"imports":[]}',
    '{"compilerOptions":{"paths":[],"baseUrl":1},"extends":{},"name":"x","main":1,"module":{}}',
    '{"compilerOptions":{"paths":{"@/*":"x","@/a":[1,null,{}]}},"name":"x","exports":{".":[1,null]}}',
    '{"__proto__":{"name":"x"},"compilerOptions":{"__proto__":{"baseUrl":"."},"paths":{"__proto__":["a"]}}}',
    `${"[".repeat(200_000)}`,
    `{"name":"x","exports":${'{"a":'.repeat(20_000)}1${"}".repeat(20_000)}}`,
    `{"compilerOptions":${"{/*".repeat(50_000)}`,
  ])("%#: no lanza", (text) => {
    const index = indexOf(["a.ts", "x/b.ts"], {
      "tsconfig.json": text,
      "package.json": text,
      "x/package.json": text,
    });
    expect(resolved("./a", "b.ts", index)).toBe("a.ts");
    expect(resolved("@/a", "x/b.ts", index)).toBe("no");
    expect(["externo x", "no"]).toContain(resolved("x", "x/b.ts", index));
    expect(resolved("#x", "x/b.ts", index)).toBe("no");
  });

  it("`extends` en círculo termina", () => {
    const index = indexOf(["src/a.ts"], {
      "tsconfig.json": { extends: ["./tsconfig.json", "./tsconfig.b.json"] },
      "tsconfig.b.json": {
        extends: "./tsconfig.json",
        compilerOptions: { paths: { "@/*": ["src/*"] } },
      },
    });
    expect(resolved("@/a", "b.ts", index)).toBe("src/a.ts");
  });

  it("miles de alias y miles de imports no se multiplican sin límite", () => {
    const paths = Object.fromEntries(
      Array.from({ length: 50_000 }, (_, i) => [`@${"x".repeat(i % 50)}${i}/*`, [`./${i}/*`]]),
    );
    const index = indexOf(["src/a.ts"], { "tsconfig.json": { compilerOptions: { paths } } });
    const start = performance.now();
    for (let i = 0; i < 20_000; i += 1) resolved(`@z${i}/a`, "b.ts", index);
    expect(resolved("./src/a", "b.ts", index)).toBe("src/a.ts");
    expect(performance.now() - start).toBeLessThan(10_000);
  }, 30_000);

  it("miles de paquetes con el mismo nombre", () => {
    const configs = Object.fromEntries(
      Array.from({ length: 5_000 }, (_, i) => [`p${i}/package.json`, { name: "x" }]),
    );
    const index = indexOf([], configs);
    const start = performance.now();
    for (let i = 0; i < 20_000; i += 1) resolved(`x/${i}`, "b.ts", index);
    expect(performance.now() - start).toBeLessThan(10_000);
  }, 60_000);

  /** Con margen: la máquina de la CI va varias veces más lenta. */
  const under = (seconds: number, action: () => void) => {
    const start = performance.now();
    action();
    expect(performance.now() - start).toBeLessThan(seconds * 1_000);
  };
  const deep = Array.from({ length: 500 }, (_, i) => `d/`.repeat(i + 1).slice(0, -1));

  it("un archivo a 500 carpetas de profundidad, sin configuración o con una en cada una", () => {
    const from = `${deep.at(-1)}/a.ts`;
    const empty = indexOf([]);
    under(4, () => {
      for (let i = 0; i < 10_000; i += 1) resolved(`p${i}`, from, empty);
      for (let i = 0; i < 10_000; i += 1) resolved(`#p${i}`, from, empty);
    });
    const all = deep.flatMap((folder) => [
      [`${folder}/tsconfig.json`, { compilerOptions: { paths: { "@/*": ["x/*"] } } }],
      [`${folder}/package.json`, { imports: { "#a/*": "./x/*" } }],
    ]);
    const full = indexOf([], Object.fromEntries(all));
    under(20, () => {
      for (let i = 0; i < 20_000; i += 1) resolved(`p${i}`, from, full);
    });
    const other = indexOf([], Object.fromEntries(all));
    under(20, () => {
      for (let i = 0; i < 20_000; i += 1) resolved(`#p${i}`, from, other);
    });
  }, 60_000);

  it("cientos de tsconfig que heredan los mismos alias los comparten", () => {
    const paths = Object.fromEntries(
      Array.from({ length: 20_000 }, (_, i) => [`@${i}/*`, [`./${i}/*`]]),
    );
    const configs: Configs = { "base.json": { compilerOptions: { paths } } };
    for (let i = 0; i < 300; i += 1) configs[`p${i}/tsconfig.json`] = { extends: "../base.json" };
    const index = indexOf(["7/x.ts"], configs);
    under(4, () => {
      for (let i = 0; i < 300; i += 1) {
        expect(resolved("@7/x", `p${i}/a.ts`, index)).toBe("7/x.ts");
      }
    });
  }, 60_000);

  it("miles de `extends` a miles de paquetes con el mismo nombre", () => {
    const configs: Configs = {};
    for (let i = 0; i < 3_000; i += 1) {
      configs[`p${i}/package.json`] = { name: "x" };
      configs[`p${i}/tsconfig.json`] = { extends: Array.from({ length: 32 }, () => "x/falta") };
    }
    const index = indexOf([], configs);
    under(20, () => {
      for (let i = 0; i < 3_000; i += 1) resolved("y", `p${i}/a.ts`, index);
    });
  }, 60_000);

  /** Lo que se ha preguntado, en caracteres: no depende de la máquina. */
  const counting = (index: ProjectIndex) => {
    const asked = { characters: 0 };
    const has = (path: string) => {
      asked.characters += path.length;
      return index.has(path);
    };
    return { asked, index: { ...index, has } };
  };
  const long = "a/".repeat(400);

  it.each<[string, Configs, (i: number) => string]>([
    [
      "`baseUrl` largos",
      Object.fromEntries(
        Array.from({ length: 5_000 }, (_, i) => [
          `tsconfig.${i}.json`,
          { compilerOptions: { baseUrl: `./${long}${i}` } },
        ]),
      ),
      (i) => `p${i}`,
    ],
    [
      "alias con destinos largos",
      {
        "tsconfig.json": {
          compilerOptions: {
            paths: { "*": Array.from({ length: 1_000 }, (_, i) => `./dist/lib/${long}${i}/x`) },
          },
        },
      },
      (i) => `p${i}`,
    ],
    [
      "`exports` con destinos largos",
      {
        "package.json": {
          name: "u",
          exports: { "./*": Array.from({ length: 100 }, (_, i) => `./dist/lib/${long}${i}/*.js`) },
        },
      },
      (i) => `u/p${i}`,
    ],
    [
      "`imports` con destinos largos",
      {
        "package.json": {
          imports: { "#*": Array.from({ length: 100 }, (_, i) => `./dist/lib/${long}${i}/*.js`) },
        },
      },
      (i) => `#p${i}`,
    ],
  ])(
    "R29: el tope cuenta el largo de las rutas: %s",
    (_, configs, specifier) => {
      const { asked, index } = counting(indexOf(["a.ts"], configs));
      for (let i = 0; i < 5_000; i += 1) resolved(specifier(i), "a.ts", index);
      expect(resolved(specifier(0), "a.ts", index)).toBe("agotado");
      expect(asked.characters).toBeLessThan(2_000_000_000);
    },
    120_000,
  );

  it("R13: no repite la búsqueda en los tsconfig que heredan lo mismo", () => {
    const configs: Configs = {
      "tsconfig.base.json": { compilerOptions: { baseUrl: ".", paths: { "@o/a": ["a.ts"] } } },
      "libs/a/tsconfig.json": { extends: "../../tsconfig.base.json" },
      "libs/a/tsconfig.lib.json": { extends: "./tsconfig.json" },
      "libs/a/tsconfig.spec.json": { extends: "./tsconfig.json" },
    };
    const searched = (paths: Configs) => {
      const { asked, index } = counting(indexOf([], paths));
      expect(resolved("react", "libs/a/b.ts", index)).toBe("externo react");
      return asked.characters;
    };
    const { "tsconfig.base.json": base = {} } = configs;
    expect(searched(configs)).toBe(searched({ "tsconfig.base.json": base }));
  });

  it("R13: con configDir, cada carpeta busca en la suya", () => {
    // biome-ignore lint/suspicious/noTemplateCurlyInString: así se escribe en un tsconfig
    const paths = { "@/*": ["${configDir}/src/*"] };
    const index = indexOf(["src/x.ts"], {
      "tsconfig.json": { compilerOptions: { baseUrl: ".", paths } },
      "app/tsconfig.json": { extends: "../tsconfig.json" },
    });
    expect(resolved("@/x", "app/b.ts", index)).toBe("src/x.ts");
  });

  it("un destino con miles de `*` no crece sin límite", () => {
    const targets = Array.from({ length: 100 }, () => "*".repeat(1_000));
    const index = indexOf([], { "p/package.json": { name: "u", exports: { "./*": targets } } });
    under(4, () => {
      for (let i = 0; i < 1_000; i += 1) resolved(`u/${"a".repeat(900)}${i}`, "a.ts", index);
    });
  }, 60_000);

  it("R29: agotado el tope, no dice que no está; las rutas relativas siguen", () => {
    const paths = { "*": Array.from({ length: 10_000 }, (_, i) => `../${i}`), "@/*": ["./src/*"] };
    const index = indexOf(["src/a.ts", "own/index.ts", "own/b.ts"], {
      "tsconfig.json": { compilerOptions: { paths } },
      "own/package.json": { name: "own", main: "b.js" },
    });
    expect(resolved("@/a", "b.ts", index)).toBe("src/a.ts");
    for (let i = 0; i < 101; i += 1) resolved(`p${i}`, "b.ts", index);
    expect(resolved("@/a", "b.ts", index)).toBe("agotado");
    expect(resolved("react", "b.ts", index)).toBe("agotado");
    expect(resolved("own", "b.ts", index)).toBe("agotado");
    // Con un `package.json` no se sabe a cuál de los dos va.
    expect(resolved("./own", "b.ts", index)).toBe("agotado");
    expect(resolved("./src/a", "b.ts", index)).toBe("src/a.ts");
    expect(resolved("./falta", "b.ts", index)).toBe("no");
  }, 60_000);

  it("un texto enorme no es un archivo ni un paquete", () => {
    const index = indexOf(["a.ts"], { "tsconfig.json": { compilerOptions: { baseUrl: "." } } });
    expect(resolved(`./${"a/".repeat(MB / 2)}`, "b.ts", index)).toBe("no");
    expect(resolved("a".repeat(MB), "b.ts", index)).toBe("externo null");
  });
});
