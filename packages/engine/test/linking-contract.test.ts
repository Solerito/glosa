// Lo que la 3.2 añade al contrato entre los adaptadores y el enlazador, con extracciones escritas a
// mano: el enlazador no sabe de qué lenguaje son.
import { describe, expect, it } from "vitest";
import {
  type ImportResolution,
  type LinkResult,
  linkProject,
  moduleId,
  type ProjectIndex,
} from "../src";
import { endpointLine } from "./endpoints-format";
import { endpoint, imported, mount, ref, source, sym } from "./linking-contract-helpers";
import { relationLine } from "./linking-helpers";

/** Un especificador es la ruta del archivo; `dir:` una carpeta sin archivo y `ext:` un paquete. */
/** Lo de un módulo abierto: se ve lo `static` desde un objeto y llamar a una clase la crea. */
const OPEN = { passesStars: true, seesStatic: true, mayConstruct: true };

function resolveImport(specifier: string, _from: string, index: ProjectIndex): ImportResolution {
  if (specifier.startsWith("ext:")) {
    return { kind: "external", packageName: specifier.slice("ext:".length) };
  }
  if (specifier.startsWith("dir:")) return { kind: "modules", ids: [] };
  return index.has(specifier)
    ? { kind: "modules", ids: [moduleId(specifier)] }
    : { kind: "unresolved" };
}

function link(...extractions: ReturnType<typeof source>[]): LinkResult {
  return linkProject({
    extractions,
    adapters: [{ id: "x", resolveImport }],
    files: extractions.map(({ module }) => module.path),
    configs: new Map(),
  });
}

const lines = (result: LinkResult) => result.relations.map(relationLine);
const calls = (result: LinkResult) => lines(result).filter((line) => !line.includes(" imports "));
const routes = (result: LinkResult) => result.endpoints.map(endpointLine);

describe("`local: *` abre todo lo que exporta el destino", () => {
  const lib = source("lib", {
    symbols: [sym("lib", "shown"), sym("lib", "_hidden")],
    exports: ["shown"],
    open: OPEN,
  });

  it("trae lo exportado y no lo demás", () => {
    const main = source("main", {
      imports: [imported("lib", ["*", "*"])],
      references: [ref("main", "shown"), ref("main", "_hidden")],
    });
    expect(calls(link(lib, main))).toEqual(["main calls lib#shown"]);
  });

  it("se sigue por varios archivos y en círculo termina", () => {
    const a = source("a", { imports: [imported("b", ["*", "*"])], open: OPEN });
    const b = source("b", {
      imports: [imported("a", ["*", "*"]), imported("lib", ["*", "*"])],
      open: OPEN,
    });
    const main = source("main", {
      imports: [imported("a", ["*", "*"])],
      references: [ref("main", "shown"), ref("main", "missing")],
    });
    expect(calls(link(lib, a, b, main))).toEqual(["main calls lib#shown"]);
  });

  it("un nombre propio o importado por su nombre manda", () => {
    const other = source("other", { symbols: [sym("other", "shown")], exports: ["shown"] });
    const own = source("own", {
      symbols: [sym("own", "shown")],
      imports: [imported("lib", ["*", "*"])],
      references: [ref("own", "shown")],
    });
    const named = source("named", {
      imports: [imported("lib", ["*", "*"]), imported("other", ["shown", "shown"])],
      references: [ref("named", "shown")],
    });
    expect(calls(link(lib, other, own, named))).toEqual([
      "named calls other#shown",
      "own calls own#shown",
    ]);
  });

  it("un módulo que dice lo que exporta no pasa lo que se ha llevado de otros", () => {
    const closed = source("closed", {
      symbols: [sym("closed", "mine")],
      exports: ["mine"],
      imports: [imported("lib", ["*", "*"])],
      open: { ...OPEN, passesStars: false },
    });
    const main = source("main", {
      imports: [imported("closed", ["*", "*"])],
      references: [ref("main", "shown"), ref("main", "mine")],
    });
    expect(calls(link(lib, closed, main))).toEqual(["main calls closed#mine"]);
  });
});

describe("lo no exportado también se puede importar", () => {
  const lib = source("lib", {
    symbols: [sym("lib", "_hidden")],
    open: OPEN,
  });

  it("por su nombre, y la relación es segura", () => {
    const main = source("main", {
      imports: [imported("lib", ["_hidden", "_hidden"])],
      references: [ref("main", "_hidden")],
    });
    expect(calls(link(lib, main))).toEqual(["main calls lib#_hidden"]);
  });

  it("también lo que el módulo ha importado, en cadena", () => {
    const middle = source("middle", {
      imports: [imported("lib", ["_hidden", "again"])],
      open: OPEN,
    });
    const main = source("main", {
      imports: [imported("middle", ["again", "again"])],
      references: [ref("main", "again")],
    });
    expect(calls(link(lib, middle, main))).toEqual(["main calls lib#_hidden"]);
  });

  it("sin decirlo, no", () => {
    const shut = source("shut", { symbols: [sym("shut", "_hidden")] });
    const main = source("main", {
      imports: [imported("shut", ["_hidden", "_hidden"])],
      references: [ref("main", "_hidden")],
    });
    expect(calls(link(shut, main))).toEqual([]);
  });
});

describe("un nombre que puede ser un submódulo", () => {
  const sub = source("pkg/sub", { symbols: [sym("pkg/sub", "f")], exports: ["f"] });
  const name = ["sub", "sub", "pkg/sub"] as const;

  it("lo es si el módulo no lo declara", () => {
    const pkg = source("pkg/init", { open: OPEN });
    const main = source("main", {
      imports: [imported("pkg/init", [...name])],
      references: [ref("main", "f", { kind: "name", name: "sub" })],
    });
    expect(lines(link(pkg, sub, main))).toEqual(["main imports pkg/sub", "main calls pkg/sub#f"]);
  });

  it("no lo es si lo declara", () => {
    const pkg = source("pkg/init", {
      symbols: [sym("pkg/init", "sub")],
      exports: ["sub"],
      open: OPEN,
    });
    const main = source("main", {
      imports: [imported("pkg/init", [...name])],
      references: [ref("main", "sub")],
    });
    expect(lines(link(pkg, sub, main))).toEqual([
      "main imports pkg/init",
      "main calls pkg/init#sub",
    ]);
  });

  it("que un módulo se lo pida a sí mismo no es declararlo", () => {
    const pkg = source("pkg/init", {
      imports: [imported("pkg/init", [...name])],
      open: OPEN,
    });
    const main = source("main", {
      imports: [imported("pkg/init", [...name])],
      references: [ref("main", "f", { kind: "name", name: "sub" })],
    });
    expect(lines(link(pkg, sub, main))).toEqual([
      "main imports pkg/sub",
      "pkg/init imports pkg/sub",
      "main calls pkg/sub#f",
    ]);
  });

  it("de una carpeta sin archivo, lo que no está se avisa", () => {
    const main = source("main", {
      imports: [imported("dir:pkg", ["gone", "gone", "pkg/gone"])],
    });
    const result = link(main);
    expect(result.relations).toEqual([]);
    expect(result.diagnostics.map(({ params }) => params.specifier)).toEqual(["pkg/gone"]);
  });
});

describe("receptor de un tipo", () => {
  const repo = source("repo", {
    symbols: [
      sym("repo", "Repo", "class"),
      sym("repo", "Repo.save", "method"),
      sym("repo", "Repo.make", "method", { modifiers: ["static"] }),
    ],
    exports: ["Repo"],
  });
  const typed = (name: string, method: string) => ref("main", method, { kind: "type", name });
  const main = (...references: ReturnType<typeof ref>[]) =>
    source("main", {
      open: OPEN,
      symbols: [sym("main", "value", "variable"), sym("main", "Other.save", "method")],
      imports: [imported("repo", ["Repo", "Repo"]), imported("ext:orm", ["Session", "Session"])],
      references,
    });

  it("busca en ese tipo, y es seguro", () => {
    expect(calls(link(repo, main(typed("Repo", "save"), typed("Repo", "make"))))).toEqual([
      "main calls repo#Repo.save",
      "main calls repo#Repo.make",
    ]);
  });

  it("de un tipo de fuera o del lenguaje no sale nada", () => {
    expect(calls(link(repo, main(typed("Session", "save"), typed("list", "save"))))).toEqual([]);
  });

  it("de algo que no es un tipo no se sabe: queda el nombre", () => {
    expect(calls(link(repo, main(typed("value", "save"))))).toEqual([
      "main calls main#Other.save|repo#Repo.save ambiguous",
    ]);
  });
});

describe("lo static desde self y varias bases", () => {
  const base = (kind = "class" as const) => [
    sym("m", "A", kind),
    sym("m", "A.f", "method"),
    sym("m", "A.s", "method", { modifiers: ["static"] }),
  ];
  const child = [sym("m", "C", "class"), sym("m", "C.run", "method")];
  const self = (name: string) => ref("m#C.run", name, { kind: "self" });
  const extend = (name: string) => ref("m#C", name, { kind: "none" }, { kind: "extends" });

  it("self ve lo static solo si el archivo lo dice", () => {
    const symbols = [...base(), ...child];
    const without = source("m", { symbols, references: [extend("A"), self("s")] });
    expect(calls(link(without))).toEqual(["m#C extends m#A"]);
    const seen = source("m", { open: OPEN, symbols, references: [extend("A"), self("s")] });
    expect(calls(link(seen))).toEqual(["m#C extends m#A", "m#C.run calls m#A.s"]);
  });

  it("si una base de fuera va antes, lo encontrado después solo es probable", () => {
    const file = source("m", {
      open: OPEN,
      symbols: [...base(), ...child],
      imports: [imported("ext:lib", ["View", "View"])],
      references: [extend("View"), extend("A"), self("f")],
    });
    expect(calls(link(file)).at(-1)).toBe("m#C.run calls m#A.f inferred");
  });

  it("si la base de fuera va detrás, es seguro", () => {
    const file = source("m", {
      open: OPEN,
      symbols: [...base(), ...child],
      imports: [imported("ext:lib", ["View", "View"])],
      references: [extend("A"), extend("View"), self("f")],
    });
    expect(calls(link(file)).at(-1)).toBe("m#C.run calls m#A.f");
  });

  // 3.9, fallo 104: en un módulo abierto las bases mandan de izquierda a derecha (3.2). Antes se
  // daba por ambiguo.
  it("de dos ramas que lo tienen manda la izquierda, aunque lo tenga más arriba", () => {
    const file = source("m", {
      open: OPEN,
      symbols: [
        ...base(),
        sym("m", "Up", "class"),
        sym("m", "Up.f", "method"),
        sym("m", "B", "class"),
        ...child,
      ],
      references: [
        ref("m#B", "Up", { kind: "none" }, { kind: "extends" }),
        extend("B"),
        extend("A"),
        self("f"),
      ],
    });
    expect(calls(link(file)).at(-1)).toBe("m#C.run calls m#Up.f");
  });
});

describe("llamar a una clase la crea", () => {
  const file = (parts = {}) =>
    source("m", {
      symbols: [sym("m", "A", "class"), sym("m", "E", "enum"), sym("m", "f")],
      references: ["A", "E", "f"].map((name) => ref("m", name, { kind: "none" })),
      ...parts,
    });

  it("solo si el archivo lo dice", () => {
    expect(calls(link(file({ open: OPEN })))).toEqual([
      "m instantiates m#A",
      "m instantiates m#E",
      "m calls m#f",
    ]);
    expect(calls(link(file()))).toEqual(["m calls m#A", "m calls m#f"]);
  });
});

describe("prefijos propios, montajes que sustituyen y verbos de la vista", () => {
  const router = (name: string, prefix?: string, isRoot = false) => ({
    name,
    framework: "f",
    isRoot,
    ...(prefix && { own: { prefix, prefixFrom: null, isExact: true } }),
  });

  it("el prefijo propio se suma al montaje, o lo sustituye", () => {
    const file = source("m", {
      routers: [router("app", undefined, true), router("child", "/own")],
      mounts: [mount("app", "child", "/a"), mount("app", "child", "/b", { replaces: true })],
      endpoints: [endpoint("m", "/x", { router: "child" })],
    });
    expect(routes(link(file))).toEqual(["GET /a/own/x -", "GET /b/x -"]);
  });

  it("sin montar, queda el propio, y es dudoso", () => {
    const file = source("m", {
      routers: [router("child", "/own")],
      endpoints: [endpoint("m", "/", { router: "child" })],
    });
    expect(routes(link(file))).toEqual(["GET /own - ?"]);
  });

  const views = source("views", {
    symbols: [sym("views", "View", "class"), sym("views", "plain")],
    exports: ["View", "plain"],
    verbs: [{ symbol: "s:views#View~0", methods: ["GET", "POST"] }],
  });
  const view = (name: string, isClass: boolean) =>
    endpoint("urls", `/${name.toLowerCase()}`, {
      method: "ANY",
      methodsFromHandler: true,
      handler: { name, receiver: { kind: "none" }, ...(isClass && { isClass }) },
    });
  const urls = source("urls", {
    imports: [imported("views", ["View", "View"], ["plain", "plain"])],
    endpoints: [view("View", true), view("plain", false), view("Gone", true)],
  });

  it("los verbos son los de la vista; sin ellos, ANY; sin vista, dudoso", () => {
    expect(routes(link(views, urls))).toEqual([
      "GET /view views#View",
      "POST /view views#View",
      "ANY /plain views#plain",
      "ANY /gone - ?",
    ]);
  });

  it("una clase solo atiende si la referencia dice que puede", () => {
    const other = source("other", {
      imports: [imported("views", ["View", "View"])],
      endpoints: [
        endpoint("other", "/v", { handler: { name: "View", receiver: { kind: "none" } } }),
      ],
    });
    expect(routes(link(views, other))).toEqual(["GET /v -"]);
  });
});
