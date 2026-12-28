// Abrir, rutas, leer y decidir: R1 a R8, R12, R15 a R17 y R20.
import { deflateRawSync } from "node:zlib";
import * as fc from "fast-check";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { openInput } from "../src/input/open";
import type { ProjectOrigin } from "../src/model/project";
import {
  decisions,
  folderInput,
  LANGUAGES,
  MB,
  open,
  paths,
  source,
  zeroBomb,
  zipInput,
} from "./input-helpers";
import { buildZip, SYMLINK_MODE } from "./zip-builder";

const GITHUB: ProjectOrigin = { kind: "github", owner: "o", repo: "mi-repo", ref: "main" };

const PROJECT: Record<string, string> = {
  ".gitignore": "*.log\nsecreto/\n",
  "package.json": "{}",
  "src/a.ts": "export const a = 1;\n",
  "src/.gitignore": "!si.log\n",
  "src/si.log": "x",
  "no.log": "x",
  "secreto/b.ts": "x",
};

describe("R1 a R5, R12: abrir", () => {
  it("da lo mismo con un zip que con una carpeta, en cualquier orden", async () => {
    const folder = (await open(folderInput(PROJECT))).inventory;
    await fc.assert(
      fc.asyncProperty(
        fc.shuffledSubarray(Object.entries(PROJECT), { minLength: Object.keys(PROJECT).length }),
        async (entries) => {
          const zipped = await open(
            zipInput(entries.map(([name, data]) => ({ name: `raiz/${name}`, data }))),
          );
          expect(zipped.inventory).toEqual({
            ...folder,
            name: "proyecto",
            origin: { kind: "zip", fileName: "proyecto.zip" },
          });
        },
      ),
      { numRuns: 20 },
    );
  });

  it("ordena los archivos por ruta", async () => {
    const project = await open(folderInput({ "b.ts": "", "a/z.ts": "", "A.ts": "", "a.ts": "" }));
    expect(paths(project)).toEqual(["A.ts", "a.ts", "a/z.ts", "b.ts"]);
  });

  it.each([
    ["todo cuelga de una carpeta", ["r/a.ts", "r/b/c.ts"], ["a.ts", "b/c.ts"]],
    ["hay una entrada de la propia carpeta", ["r/", "r/a.ts"], ["a.ts"]],
    ["`__MACOSX` no cuenta", ["r/a.ts", "__MACOSX/r/._a.ts"], ["a.ts"]],
    ["lo inseguro no cuenta", ["r/a.ts", "../x.ts"], ["a.ts"]],
    ["hay dos carpetas", ["r/a.ts", "s/b.ts"], ["r/a.ts", "s/b.ts"]],
    ["hay un archivo suelto", ["r/a.ts", "b.ts"], ["b.ts", "r/a.ts"]],
    ["solo se quita una", ["r/s/a.ts"], ["s/a.ts"]],
    ["la carpeta no se recorre", ["node_modules/a.js"], []],
  ])("cuando %s, las rutas quedan bien", async (_, names, expected) => {
    const project = await open(zipInput(names.map((name) => ({ name }))));
    expect(paths(project)).toEqual(expected);
  });

  it("no quita nada de una carpeta", async () => {
    expect(paths(await open(folderInput({ "r/a.ts": "" })))).toEqual(["r/a.ts"]);
  });

  it.each<[ProjectOrigin, string]>([
    [{ kind: "zip", fileName: "mi.proyecto.ZIP" }, "mi.proyecto"],
    [{ kind: "zip", fileName: "sin-extension" }, "sin-extension"],
    [GITHUB, "mi-repo"],
    [{ kind: "sample" }, "raiz"],
  ])("llama al proyecto de %j %s", async (origin, name) => {
    const project = await open(zipInput([{ name: "raiz/a.ts" }], origin));
    expect(project.inventory.name).toBe(name);
    expect(project.inventory.origin).toEqual(origin);
  });

  it("usa el nombre de la carpeta elegida", async () => {
    expect((await open(folderInput({}))).inventory.name).toBe("carpeta");
  });

  it.each([
    ["una carpeta vacía", folderInput({})],
    ["un zip sin entradas", zipInput([])],
  ])("da un inventario vacío con %s", async (_, input) => {
    const { inventory } = await open(input);
    expect([inventory.files, inventory.omittedFolders, inventory.diagnostics]).toEqual([
      [],
      [],
      [],
    ]);
  });

  it("de una carpeta solo lee los `.gitignore` que mandan", async () => {
    const sources = {
      ".gitignore": source("no/\n"),
      "a.ts": source("x"),
      "sub/.gitignore": source(""),
      "no/.gitignore": source(""),
      "node_modules/.gitignore": source(""),
    };
    await open(folderInput(sources));
    expect(Object.values(sources).map((s) => s.reads)).toEqual([1, 0, 1, 0, 0]);
  });

  it("de un zip solo descomprime los `.gitignore`", async () => {
    let streams = 0;
    const Real = DecompressionStream;
    onTestFinished(() => {
      vi.unstubAllGlobals();
    });
    vi.stubGlobal(
      "DecompressionStream",
      class extends Real {
        constructor(format: "deflate-raw") {
          super(format);
          streams += 1;
        }
      },
    );
    const project = await open(
      zipInput([
        { name: ".gitignore", data: "nada\n" },
        { name: "a.ts", data: "hola" },
        { name: "b.ts", data: "adiós" },
        { name: "mal.ts", compressed: new Uint8Array([255, 255]) },
      ]),
    );
    expect(streams).toBe(1);
    expect(await project.read("a.ts")).toMatchObject({ text: "hola" });
    expect(streams).toBe(2);
  });

  it.each([
    ["no es un zip", source("esto no es un zip")],
    ["está vacío", source("")],
    ["está cifrado", source(buildZip([{ name: "a.ts", flags: 1 }]))],
    [
      "no se puede leer",
      { size: 10, arrayBuffer: () => Promise.reject(new Error("fallo de lectura")) },
    ],
  ])("da input-unreadable si el zip %s", async (_, data) => {
    const input = { kind: "zip", origin: { kind: "sample" }, data } as const;
    expect(await openInput(input, LANGUAGES)).toEqual({
      ok: false,
      code: "input-unreadable",
      params: {},
    });
  });

  it("aplica `.gitignore` en zips y carpetas, pero no en repositorios de GitHub", async () => {
    const entries = [{ name: "r/.gitignore", data: "lib/\n" }, { name: "r/src/lib/a.ts" }];
    const zipped = await open(zipInput(entries));
    expect(decisions(zipped.inventory.files)["src/lib/a.ts"]).toBe("gitignore");
    const repo = await open(zipInput(entries, GITHUB));
    expect(decisions(repo.inventory.files)["src/lib/a.ts"]).toBe("include");
  });

  it("sigue sin un `.gitignore` que no se puede leer, y lo dice", async () => {
    const project = await open(
      zipInput([
        { name: ".gitignore", data: "*.ts\n", crc: 1 },
        { name: "a.ts" },
        { name: "b/.gitignore", data: Buffer.alloc(MB + 1, 10), declaredSize: 5 },
        { name: "b/c.ts" },
      ]),
    );
    expect(decisions(project.inventory.files)).toMatchObject({ "a.ts": "include" });
    expect(project.inventory.diagnostics.map((d) => [d.code, d.at?.path])).toEqual([
      ["file-too-large", "b/.gitignore"],
      ["read-error", ".gitignore"],
    ]);
  });
});

describe("R6 a R8: rutas", () => {
  it.each([
    ...["../a.ts", "/a.ts", "C:\\a.ts", "C:a.ts", "a\\b.ts", "a\0.ts", "a//b.ts", "a/./b.ts"],
    ...["a/../../b.ts", "././a.ts", "./../a.ts", "/", "", "../", `${"a".repeat(1022)}.ts`],
  ])("rechaza %j y sigue con lo demás", async (name) => {
    // Con una `/` en otra ruta: sin ninguna, la barra invertida es un separador (R21).
    const project = await open(zipInput([{ name }, { name: "bien.ts" }, { name: "c/otro.ts" }]));
    expect(paths(project)).toEqual(["bien.ts", "c/otro.ts"]);
    expect(project.inventory.diagnostics).toEqual([
      {
        severity: "warning",
        code: "unsafe-path",
        params: { path: name.slice(0, 200) },
        at: null,
      },
    ]);
  });

  it("quita un `./` inicial y admite 1.024 caracteres", async () => {
    const long = `${"a".repeat(1021)}.ts`;
    const project = await open(folderInput({ "./a.ts": "", [long]: "" }));
    expect(paths(project)).toEqual(["a.ts", long]);
    expect(project.inventory.diagnostics).toEqual([]);
  });

  it("no parte un carácter al recortar", async () => {
    const name = `../${"a".repeat(196)}😀`;
    const project = await open(folderInput({ [name]: "" }));
    expect(project.inventory.diagnostics[0]?.params.path).toBe(name.slice(0, 199));
  });

  it("no sigue ni lee un enlace simbólico, tampoco un `.gitignore`", async () => {
    const project = await open(
      zipInput([
        { name: "a.ts" },
        { name: "enlace.ts", data: "a.ts", mode: SYMLINK_MODE },
        { name: ".gitignore", data: "*.ts", mode: SYMLINK_MODE },
      ]),
    );
    expect(decisions(project.inventory.files)).toEqual({
      ".gitignore": "unsafe-path!",
      "a.ts": "include",
      "enlace.ts": "unsafe-path!",
    });
    expect(await project.read("enlace.ts")).toEqual({ kind: "failed", reason: "read-error" });
  });

  it("de una ruta repetida vale la última, y lo dice", async () => {
    const project = await open(
      zipInput([
        { name: "a.ts", data: "primero" },
        { name: "./a.ts", data: "segundo" },
        { name: "b.ts" },
      ]),
    );
    expect(paths(project)).toEqual(["a.ts", "b.ts"]);
    expect(project.inventory.files[0]?.size).toBe(7);
    expect(project.inventory.diagnostics).toEqual([
      {
        severity: "warning",
        code: "read-error",
        params: { path: "a.ts", copies: 2 },
        at: { path: "a.ts", span: null },
      },
    ]);
    expect(await project.read("a.ts")).toMatchObject({ text: "segundo" });
  });

  it.each([
    ["en UTF-8", Buffer.from("ñ".repeat(30_000))],
    ["en CP437", Buffer.alloc(60_000, 0xa4)],
  ])("rechaza un nombre desmesurado %s y enseña su principio", async (_, name) => {
    const project = await open(zipInput([{ name }, { name: "bien.ts" }]));
    expect(paths(project)).toEqual(["bien.ts"]);
    expect(project.inventory.diagnostics.map((d) => d.params.path)).toEqual(["ñ".repeat(200)]);
  });

  it("no aparta una carpeta cuya ruta deja de ser segura sin la raíz", async () => {
    const project = await open(
      zipInput([{ name: "proj/C:/node_modules/x.js" }, { name: "proj/b.ts" }]),
    );
    expect(paths(project)).toEqual(["b.ts"]);
    expect(project.inventory.omittedFolders).toEqual([]);
    expect(project.inventory.diagnostics.map((d) => d.code)).toEqual(["unsafe-path"]);
  });

  it("mide el largo sin la carpeta raíz, por larga que sea", async () => {
    const root = "r".repeat(300);
    const long = `${"a".repeat(1021)}.ts`;
    const project = await open(zipInput([{ name: `${root}/${long}` }, { name: `${root}/b.ts` }]));
    expect(paths(project)).toEqual([long, "b.ts"]);
    expect(project.inventory.diagnostics).toEqual([]);
  });

  it("trata `__proto__` como un nombre más", async () => {
    const project = await open(
      zipInput([{ name: "__proto__/constructor.ts", data: "x" }, { name: "__proto__.ts" }]),
    );
    expect(paths(project)).toEqual(["__proto__.ts", "__proto__/constructor.ts"]);
    expect(await project.read("__proto__/constructor.ts")).toMatchObject({ text: "x" });
    expect(await project.read("constructor")).toMatchObject({ kind: "failed" });
  });
});

describe("R21: zips con `\\` como separador", () => {
  const zip = (...names: string[]) => open(zipInput(names.map((name) => ({ name, data: "x" }))));

  it("entiende carpetas, la raíz y lo que no se recorre", async () => {
    const project = await zip("p\\", "p\\src\\a.ts", "p\\node_modules\\x\\i.js", "p\\b.ts");
    expect(paths(project)).toEqual(["b.ts", "src/a.ts"]);
    expect(project.inventory.omittedFolders).toEqual([
      { path: "node_modules", reason: "dependency" },
    ]);
    expect(project.inventory.diagnostics).toEqual([]);
  });

  it("sigue rechazando lo inseguro, con la ruta tal como venía", async () => {
    const unsafe = [
      "..\\fuera.ts",
      "\\absoluta.ts",
      "C:\\unidad.ts",
      "a\\..\\..\\b.ts",
      "a\\\\b.ts",
    ];
    const project = await zip("bien.ts", ...unsafe);
    expect(paths(project)).toEqual(["bien.ts"]);
    const rejected = project.inventory.diagnostics.map((d) => d.params.path);
    expect(rejected.sort()).toEqual([...unsafe].sort());
  });

  it("si alguna ruta lleva `/`, un nombre con `\\` no se toca y se rechaza", async () => {
    const project = await zip("c.ts", "src/a.ts", "src\\b.ts");
    expect(paths(project)).toEqual(["c.ts", "src/a.ts"]);
    expect(project.inventory.diagnostics).toMatchObject([
      { code: "unsafe-path", params: { path: "src\\b.ts" } },
    ]);
  });
});

describe("R15 a R17: leer", () => {
  const read = async (data: string | Uint8Array) => {
    const project = await open(zipInput([{ name: "a.ts", data }]));
    return project.read("a.ts");
  };

  it("entrega el texto tal cual y sus bytes", async () => {
    const content = "\ufeffuno\r\ndos\nñ\r";
    expect(await read(content)).toEqual({
      kind: "text",
      text: content,
      bytes: new Uint8Array(Buffer.from(content)),
    });
  });

  it.each([
    ["little endian", Buffer.from("\ufeffaño\r\n", "utf16le")],
    ["big endian", Buffer.from("\ufeffaño\r\n", "utf16le").swap16()],
  ])("admite UTF-16 %s con BOM", async (_, data) => {
    expect(await read(data)).toMatchObject({ kind: "text", text: "\ufeffaño\r\n" });
  });

  it("pone U+FFFD donde los bytes no valen", async () => {
    expect(await read(Buffer.from("año", "latin1"))).toMatchObject({ text: "a\ufffdo" });
  });

  it.each([
    ["un NUL en UTF-8", Buffer.from("a\0b")],
    ["un NUL en UTF-16", Buffer.from("\ufeffa\0", "utf16le")],
    ["UTF-16 sin BOM", Buffer.from("ab", "utf16le")],
  ])("da binary con %s", async (_, data) => {
    expect(await read(data)).toEqual({ kind: "skipped", reason: "binary" });
  });

  it("corta una bomba declarada como 1 KB y lee el resto", async () => {
    const bomb = zeroBomb(50);
    const project = await open(
      zipInput([
        { name: "bomba.ts", ...bomb, declaredSize: 1024 },
        { name: "bien.ts", data: "hola" },
      ]),
    );
    expect(await project.read("bomba.ts")).toEqual({ kind: "skipped", reason: "too-large" });
    expect(await project.read("bien.ts")).toMatchObject({ text: "hola" });
  });

  it.each([
    ["está dañado", { compressed: new Uint8Array([255, 255, 255]) }],
    ["está truncado", { compressed: deflateRawSync("hola hola").subarray(0, 2) }],
    ["no mide lo declarado", { declaredSize: 3 }],
    ["usa otro método", { method: 14 }],
  ])("da read-error si un archivo %s, sin afectar a los demás", async (_, override) => {
    const project = await open(
      zipInput([
        { name: "mal.ts", data: "hola hola", ...override },
        { name: "bien.ts", data: "hola" },
      ]),
    );
    expect(await project.read("mal.ts")).toEqual({ kind: "failed", reason: "read-error" });
    expect(await project.read("bien.ts")).toMatchObject({ text: "hola" });
  });

  it.each([
    ["rechaza la lectura", { size: 1, arrayBuffer: () => Promise.reject(new Error("fallo")) }],
    ["no mide lo que dijo", source("hola", 2)],
  ])("da read-error si en una carpeta un archivo %s", async (_, data) => {
    const project = await open(folderInput({ "a.ts": data }));
    expect(await project.read("a.ts")).toEqual({ kind: "failed", reason: "read-error" });
  });

  it("da too-large si en una carpeta un archivo crece después de abrir", async () => {
    const project = await open(folderInput({ "a.ts": source(new Uint8Array(MB + 1), 10) }));
    expect(await project.read("a.ts")).toEqual({ kind: "skipped", reason: "too-large" });
  });

  it("no lee lo que no está incluido ni lo que no existe", async () => {
    const project = await open(folderInput({ ".env": "CLAVE=1", "a.ts": "x", "b.ts": "x" }));
    const failed = { kind: "failed", reason: "read-error" };
    expect(await project.read(".env")).toEqual(failed);
    expect(await project.read("nada.ts")).toEqual(failed);
    project.select([{ path: "a.ts", include: false }]);
    expect(await project.read("a.ts")).toEqual(failed);
  });

  it("no se deja cambiar el inventario desde fuera", async () => {
    const project = await open(folderInput({ ".env": "CLAVE=1", "a.ts": "x" }));
    const env = project.inventory.files[0];
    if (env) env.decision = { kind: "include" };
    expect(await project.read(".env")).toMatchObject({ kind: "failed" });
    const selected = project.select([]);
    expect(selected.ok && selected.inventory.files[0]?.decision.kind).toBe("skip");
  });
});

describe("R20: decisión del usuario", () => {
  const files = {
    ".gitignore": "ignorado.ts\n",
    ".env": "x",
    "a.ts": "x",
    "b.ts": "x",
    "ignorado.ts": "x",
  };
  const selected = async (overrides: { path: string; include: boolean }[]) => {
    const project = await open(folderInput(files));
    const result = project.select(overrides);
    if (!result.ok) throw new Error(result.code);
    return { project, decided: decisions(result.inventory.files) };
  };

  it("excluye e incluye, pero nunca lo bloqueado ni lo que no existe", async () => {
    const { project, decided } = await selected([
      { path: "a.ts", include: false },
      { path: "ignorado.ts", include: true },
      { path: ".env", include: true },
      { path: "nada.ts", include: true },
      { path: "__proto__", include: true },
    ]);
    expect(decided).toEqual({
      ".env": "secret-file!",
      ".gitignore": "include",
      "a.ts": "user-excluded",
      "b.ts": "include",
      "ignorado.ts": "include",
    });
    expect(await project.read("ignorado.ts")).toMatchObject({ kind: "text" });
    expect(await project.read("a.ts")).toMatchObject({ kind: "failed" });
  });

  it("parte siempre del inventario, no de la selección anterior", async () => {
    const { project } = await selected([{ path: "a.ts", include: false }]);
    const again = project.select([{ path: "b.ts", include: false }]);
    expect(again.ok && decisions(again.inventory.files)).toMatchObject({
      "a.ts": "include",
      "b.ts": "user-excluded",
    });
  });

  it("excluir lo que ya estaba saltado y bloqueado no lo cambia", async () => {
    const { decided } = await selected([{ path: ".env", include: false }]);
    expect(decided[".env"]).toBe("secret-file!");
  });

  it("sin código incluido da no-supported-files y conserva la selección", async () => {
    const project = await open(folderInput(files));
    const result = project.select([
      { path: "a.ts", include: false },
      { path: "b.ts", include: false },
    ]);
    expect(result).toEqual({ ok: false, code: "no-supported-files", params: {} });
    expect(await project.read("a.ts")).toMatchObject({ kind: "text" });
  });

  it("abre un proyecto sin código y lo dice al seleccionar", async () => {
    const project = await open(folderInput({ "README.md": "x" }));
    expect(project.select([])).toMatchObject({ ok: false, code: "no-supported-files" });
  });
});
