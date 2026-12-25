import { describe, expect, it } from "vitest";
import {
  MODEL_VERSION,
  moduleId,
  type ProjectOrigin,
  readStoredProject,
  type StoredProject,
  symbolId,
} from "../src";
import { CART, README, SKIPPED, sampleProject, UTIL } from "./sample-project";

const INVALID = { ok: false, reason: "invalid" };
const VERSION = { ok: false, reason: "version" };

/** La muestra con un solo cambio. El cambio puede saltarse los tipos: es lo que se prueba. */
// biome-ignore lint/suspicious/noExplicitAny: los cambios rompen el tipo a propósito
function broken(change: (project: any) => void) {
  const project = sampleProject();
  change(project);
  return readStoredProject(project);
}

describe("R2 y R7: el proyecto se guarda y se recupera igual", () => {
  it("sale idéntico", () => {
    expect(readStoredProject(sampleProject())).toStrictEqual({
      ok: true,
      project: sampleProject(),
    });
  });

  it.each([
    ["JSON", (value: StoredProject) => JSON.parse(JSON.stringify(value)) as unknown],
    ["structuredClone", (value: StoredProject) => structuredClone(value) as unknown],
  ])("sale idéntico tras pasar por %s", (_, copy) => {
    const copied = copy(sampleProject());
    expect(copied).toStrictEqual(sampleProject());
    expect(readStoredProject(copied)).toStrictEqual({ ok: true, project: sampleProject() });
  });

  it.each<ProjectOrigin>([
    { kind: "zip", fileName: "a.zip" },
    { kind: "folder", folderName: "a" },
    { kind: "github", owner: "o", repo: "r", ref: "feature/x" },
    { kind: "sample" },
  ])("admite el origen %o", (origin) => {
    const project = sampleProject();
    project.model.origin = origin;
    expect(readStoredProject(project)).toStrictEqual({ ok: true, project });
  });

  it("conserva __proto__ y constructor como nombres", () => {
    const result = readStoredProject(sampleProject());
    if (!result.ok) throw new Error(result.reason);
    const names = result.project.model.symbols.map((symbol) => symbol.name);
    expect(names).toContain("__proto__");
    expect(names).toContain("constructor");
    expect(result.project.model.files.map((file) => file.path)).toContain("__proto__");
    expect(new Map(result.project.sources).get("__proto__")).toBe("x");
  });

  it("admite un proyecto sin archivos", () => {
    const project = sampleProject();
    const missing = { status: "missing" as const, lookedIn: [] };
    project.model = {
      ...project.model,
      files: [],
      modules: [],
      symbols: [],
      relations: [],
      endpoints: [],
      entities: [],
      diagnostics: [],
      coverage: { documented: 0, total: 0, byModule: [], missing: [] },
      facts: {
        name: missing,
        description: missing,
        stack: missing,
        requirements: missing,
        packageManager: missing,
        install: missing,
        scripts: missing,
        environment: missing,
        docker: missing,
        tests: missing,
        structure: missing,
        license: missing,
        existingReadme: missing,
      },
    };
    project.sources = [];
    expect(readStoredProject(project)).toStrictEqual({ ok: true, project });
  });
});

describe("R7: motivos", () => {
  it.each([null, undefined, "texto", 1, true, [], {}, { model: null }, { model: {} }])(
    "es invalid con %j",
    (value) => {
      expect(readStoredProject(value)).toStrictEqual(INVALID);
    },
  );

  it.each([0, 2, MODEL_VERSION + 0.5])("es version con modelVersion %j", (version) => {
    expect(broken((p) => (p.model.modelVersion = version))).toStrictEqual(VERSION);
  });

  it("mira la versión antes que el esquema", () => {
    expect(readStoredProject({ model: { modelVersion: 2 } })).toStrictEqual(VERSION);
  });

  it.each([undefined, "1", null, Number.NaN])("es invalid con modelVersion %j", (version) => {
    expect(broken((p) => (p.model.modelVersion = version))).toStrictEqual(INVALID);
  });

  it("es invalid sin modelVersion", () => {
    expect(broken((p) => delete p.model.modelVersion)).toStrictEqual(INVALID);
  });
});

describe("R7: nunca lanza", () => {
  const explode = () => {
    throw new Error("src/secreto.ts");
  };

  it.each([
    ["model", {}],
    ["modelVersion", { model: {} }],
  ])("con un getter que lanza en %s", (key, value) => {
    const target = key === "model" ? value : (value as { model: object }).model;
    Object.defineProperty(target, key, { get: explode, enumerable: true });
    expect(readStoredProject(value)).toStrictEqual(INVALID);
  });

  it("con un getter que lanza en un campo profundo", () => {
    const result = broken((p) =>
      Object.defineProperty(p.model.symbols[0], "name", { get: explode, enumerable: true }),
    );
    expect(result).toStrictEqual(INVALID);
  });

  it("con un Proxy que lanza en todo", () => {
    const handler = new Proxy({}, { get: () => explode });
    expect(readStoredProject(new Proxy({}, handler))).toStrictEqual(INVALID);
    expect(broken((p) => (p.model.files = new Proxy([], handler)))).toStrictEqual(INVALID);
  });

  it("con un Proxy revocado", () => {
    const { proxy, revoke } = Proxy.revocable([], {});
    revoke();
    expect(broken((p) => (p.model.files = proxy))).toStrictEqual(INVALID);
  });

  it("con datos cíclicos", () => {
    expect(broken((p) => (p.model.extra = p))).toStrictEqual(INVALID);
    expect(broken((p) => (p.model.symbols[0].valueType = p.model))).toStrictEqual(INVALID);
    expect(broken((p) => p.model.files.push(p.model.files))).toStrictEqual(INVALID);
  });

  it("con una lista con huecos enorme, sin recorrerla", () => {
    expect(broken((p) => (p.model.files.length = 2 ** 31))).toStrictEqual(INVALID);
    expect(broken((p) => (p.sources = new Array(2 ** 31)))).toStrictEqual(INVALID);
  });

  it("R9: con una jerarquía de 50.000 niveles", () => {
    const project = sampleProject();
    const base = project.model.symbols[0];
    if (!base) throw new Error("muestra vacía");
    for (let i = 0; i < 50_000; i += 1) {
      project.model.symbols.push({
        ...base,
        id: symbolId(CART, "deep", i),
        parentId: i === 0 ? null : symbolId(CART, "deep", i - 1),
      });
    }
    expect(readStoredProject(project).ok).toBe(true);

    const deepest = project.model.symbols.find((s) => s.id === symbolId(CART, "deep", 0));
    if (!deepest) throw new Error("falta el primero");
    deepest.parentId = symbolId(CART, "deep", 49_999);
    expect(readStoredProject(project)).toStrictEqual(INVALID);
  });
});

/** Cada objeto, lista y valor suelto de la muestra, con la forma de llegar hasta él. */
function paths(value: unknown, path: (string | number)[] = []): (string | number)[][] {
  if (typeof value !== "object" || value === null) return [path];
  const entries = Array.isArray(value) ? [...value.entries()] : Object.entries(value);
  // Solo el primero de cada lista con la misma forma: el resto no prueba nada nuevo.
  const seen = new Set<string>();
  return [
    path,
    ...entries.flatMap(([key, child]) => {
      if (typeof key === "number") {
        const shape = JSON.stringify(child, (_, v) => (typeof v === "object" ? v : typeof v));
        if (seen.has(shape)) return [];
        seen.add(shape);
      }
      return paths(child, [...path, key]);
    }),
  ];
}

// biome-ignore lint/suspicious/noExplicitAny: recorre la muestra por claves
function parentOf(root: any, path: (string | number)[]) {
  return path.slice(0, -1).reduce((node, key) => node[key], root);
}

describe("R8: falta, sobra o no es del tipo esperado", () => {
  const all = paths(sampleProject()).filter((path) => path.length > 0);
  const label = (path: (string | number)[]) => path.join(".");
  // `params` es un diccionario: ahí no falta ni sobra ninguna clave.
  const fields = all.filter((path) => typeof path.at(-1) === "string" && path.at(-2) !== "params");
  const objects = [[], ...all].filter((path) => {
    const value = path.reduce<unknown>((node, key) => (node as never)[key], sampleProject());
    const isObject = typeof value === "object" && value !== null && !Array.isArray(value);
    return isObject && path.at(-1) !== "params";
  });

  /** Las roturas que se cuelan: la lista dice qué campo ha fallado. */
  function accepted<T>(cases: T[], name: (item: T) => string, run: (item: T) => unknown) {
    return cases.filter((item) => JSON.stringify(run(item)) !== JSON.stringify(INVALID)).map(name);
  }

  it("hay campos que romper", () => {
    expect(fields.length).toBeGreaterThan(100);
    expect(objects.length).toBeGreaterThan(30);
  });

  it("no admite que falte ningún campo", () => {
    const run = (path: (string | number)[]) =>
      broken((p) => delete parentOf(p, path)[path.at(-1) as string]);
    expect(accepted(fields, label, run)).toEqual([]);
  });

  it("no admite ningún valor de otro tipo", () => {
    const run = (path: (string | number)[]) =>
      broken((p) => {
        const parent = parentOf(p, path);
        const key = path.at(-1) as string;
        parent[key] = typeof parent[key] === "boolean" || parent[key] === null ? Symbol() : true;
      });
    expect(accepted(all, label, run)).toEqual([]);
  });

  it("no admite ningún valor indefinido", () => {
    const run = (path: (string | number)[]) =>
      broken((p) => (parentOf(p, path)[path.at(-1) as string] = undefined));
    expect(accepted(all, label, run)).toEqual([]);
  });

  it.each(["extra", "__proto__", "constructor_"])("no admite que sobre %s", (key) => {
    const run = (path: (string | number)[]) =>
      broken((p) => {
        const target = path.length ? parentOf(p, path)[path.at(-1) as string] : p;
        Object.defineProperty(target, key, { value: 1, enumerable: true });
      });
    expect(accepted(objects, label, run)).toEqual([]);
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY])("no admite %s como número", (value) => {
    expect(broken((p) => (p.model.files[0].size = value))).toStrictEqual(INVALID);
  });

  it("no admite una propiedad suelta en una lista", () => {
    expect(broken((p) => (p.model.files.extra = 1))).toStrictEqual(INVALID);
  });

  it("no admite una tupla de tres en sources", () => {
    expect(broken((p) => p.sources[0].push("x"))).toStrictEqual(INVALID);
  });

  it.each([
    "arreglos/__tests__",
    "a..b/c...",
    "..a",
    "carpeta con espacios/ñ.ts",
    ".github/x.yml",
    "a%2F..",
    "__proto__/constructor",
  ])("admite la ruta %j", (path) => {
    expect(renamed(path).ok).toBe(true);
  });

  /** Cambia la ruta de `util` en todos los sitios a la vez: solo puede fallar la regla de rutas. */
  function renamed(path: string) {
    const json = JSON.stringify(sampleProject()).replaceAll(`"${UTIL}"`, () =>
      JSON.stringify(path),
    );
    return readStoredProject(JSON.parse(json));
  }

  const UNSAFE = [
    "",
    "/etc/passwd",
    "../a",
    "a/../b",
    "a/..",
    "..",
    ".",
    "./a",
    "a/./b",
    "a//b",
    "a/",
    "C:\\a",
    "C:/a",
    "c:a",
    "a\\b",
    "\\\\server\\x",
    "a\0b",
  ];

  it.each(UNSAFE)("no admite la ruta %j", (path) => {
    expect(renamed(path)).toStrictEqual(INVALID);
  });

  it.each(UNSAFE)("no admite %j en ningún campo de ruta suelto", (path) => {
    expect(broken((p) => (p.model.facts.structure.items[0].value.path = path))).toStrictEqual(
      INVALID,
    );
    expect(broken((p) => (p.model.facts.packageManager.lookedIn[0] = path))).toStrictEqual(INVALID);
  });
});

describe("R9: referencias", () => {
  const NOPE_SYMBOL = symbolId(CART, "no-existe", 0);
  const NOPE_MODULE = moduleId("no-existe.ts");
  const NOPE_PATH = "no-existe.ts";

  it.each<[string, Parameters<typeof broken>[0]]>([
    ["sources", (p) => (p.sources[0][0] = NOPE_PATH)],
    ["modules.path", (p) => (p.model.modules[0].path = NOPE_PATH)],
    ["modules.symbolIds", (p) => (p.model.modules[0].symbolIds[0] = NOPE_SYMBOL)],
    ["exports.symbolId", (p) => (p.model.modules[0].exports[0].symbolId = NOPE_SYMBOL)],
    ["symbols.moduleId", (p) => (p.model.symbols[0].moduleId = NOPE_MODULE)],
    ["symbols.parentId", (p) => (p.model.symbols[0].parentId = NOPE_SYMBOL)],
    ["relations.from", (p) => (p.model.relations[0].from = NOPE_SYMBOL)],
    ["relations.targets (symbol)", (p) => (p.model.relations[3].targets[1].id = NOPE_SYMBOL)],
    ["relations.targets (module)", (p) => (p.model.relations[0].targets[0].id = NOPE_MODULE)],
    [
      "relations.targets cruzado",
      (p) => (p.model.relations[0].targets[0].id = p.model.symbols[0].id),
    ],
    ["relations.at", (p) => (p.model.relations[0].at.path = NOPE_PATH)],
    ["endpoints.handlerId", (p) => (p.model.endpoints[1].handlerId = NOPE_SYMBOL)],
    ["endpoints.at", (p) => (p.model.endpoints[0].at.path = NOPE_PATH)],
    ["entities.at", (p) => (p.model.entities[0].at.path = NOPE_PATH)],
    ["facts.found", (p) => (p.model.facts.name.sources[0].path = NOPE_PATH)],
    ["facts.conflict", (p) => (p.model.facts.description.options[1].source.path = NOPE_PATH)],
    ["existingReadme", (p) => (p.model.facts.existingReadme.value = NOPE_PATH)],
    ["facts.items", (p) => (p.model.facts.scripts.items[0].sources[0].path = NOPE_PATH)],
    [
      "existingReadme en conflicto",
      (p) =>
        (p.model.facts.existingReadme = {
          status: "conflict",
          options: [README, NOPE_PATH].map((value) => ({
            value,
            source: p.model.facts.name.sources[0],
          })),
        }),
    ],
    ["coverage.byModule", (p) => (p.model.coverage.byModule[0].moduleId = NOPE_MODULE)],
    ["coverage.missing", (p) => (p.model.coverage.missing[0].symbolId = NOPE_SYMBOL)],
    ["diagnostics.at", (p) => (p.model.diagnostics[2].at.path = NOPE_PATH)],
  ])("es invalid si %s apunta a lo que no existe", (_, change) => {
    expect(broken(change)).toStrictEqual(INVALID);
  });

  it.each<[string, Parameters<typeof broken>[0]]>([
    ["archivo", (p) => p.model.files.push(p.model.files[0])],
    ["módulo", (p) => p.model.modules.push({ ...p.model.modules[0], path: README })],
    ["símbolo", (p) => p.model.symbols.push(p.model.symbols[0])],
    ["fuente", (p) => p.sources.push([CART, "otro"])],
    [
      "módulo y símbolo",
      (p) => p.model.symbols.push({ ...p.model.symbols[0], id: moduleId(CART) }),
    ],
  ])("es invalid con un identificador de %s repetido", (_, change) => {
    expect(broken(change)).toStrictEqual(INVALID);
  });

  it("es invalid si un símbolo es su padre", () => {
    expect(broken((p) => (p.model.symbols[0].parentId = p.model.symbols[0].id))).toStrictEqual(
      INVALID,
    );
  });

  it("es invalid si dos símbolos son padre el uno del otro", () => {
    const result = broken((p) => {
      const [first, second] = p.model.symbols;
      first.parentId = second.id;
      second.parentId = first.id;
    });
    expect(result).toStrictEqual(INVALID);
  });

  it("admite orígenes y diagnósticos en un archivo saltado", () => {
    expect(broken((p) => (p.model.facts.name.sources[0].path = SKIPPED)).ok).toBe(true);
    expect(broken((p) => (p.model.facts.existingReadme.value = README)).ok).toBe(true);
  });
});

describe("R10: destinos de una relación", () => {
  const TWO = [
    { kind: "external", name: "a", packageName: null },
    { kind: "external", name: "b", packageName: null },
  ];

  it.each(["exact", "inferred", "ambiguous"])("es invalid sin destinos (%s)", (confidence) => {
    const result = broken((p) => Object.assign(p.model.relations[0], { confidence, targets: [] }));
    expect(result).toStrictEqual(INVALID);
  });

  it.each(["exact", "inferred"])("es invalid %s con dos destinos", (confidence) => {
    const result = broken((p) => Object.assign(p.model.relations[0], { confidence, targets: TWO }));
    expect(result).toStrictEqual(INVALID);
  });

  it("admite ambiguous con dos destinos o con uno", () => {
    const change = (targets: unknown) =>
      broken((p) => Object.assign(p.model.relations[0], { confidence: "ambiguous", targets }));
    expect(change(TWO).ok).toBe(true);
    expect(change([TWO[0]]).ok).toBe(true);
  });
});

describe("R11: el motivo no cuenta nada del proyecto", () => {
  it("solo lleva el motivo, aunque el fallo sea una ruta o un nombre", () => {
    expect(broken((p) => (p.model.files[0].path = "../secreto/cart.ts"))).toStrictEqual(INVALID);
    expect(broken((p) => (p.model.symbols[0].secretName = "password"))).toStrictEqual(INVALID);
  });
});

describe("R15: módulos y símbolos son coherentes", () => {
  it("es invalid con dos módulos de la misma ruta", () => {
    const result = broken((p) =>
      p.model.modules.push({ ...p.model.modules[0], id: moduleId("otro"), symbolIds: [] }),
    );
    expect(result).toStrictEqual(INVALID);
  });

  const inUtil = symbolId(UTIL, "add", 0);
  const inCart = symbolId(CART, "class", 0);

  it("es invalid si un símbolo y su padre son de módulos distintos", () => {
    const result = broken((p) => {
      const add = p.model.symbols.find((symbol: { id: string }) => symbol.id === inUtil);
      add.parentId = inCart;
    });
    expect(result).toStrictEqual(INVALID);
  });

  it("es invalid si symbolIds incluye un símbolo de otro módulo", () => {
    expect(broken((p) => p.model.modules[0].symbolIds.push(inUtil))).toStrictEqual(INVALID);
    expect(broken((p) => p.model.modules[1].symbolIds.push(inCart))).toStrictEqual(INVALID);
  });

  it("admite que exports apunte a otro módulo, por las reexportaciones", () => {
    const result = broken((p) =>
      p.model.modules[0].exports.push({ name: "add", symbolId: inUtil, from: "./util" }),
    );
    expect(result.ok).toBe(true);
  });
});

describe("R16: ningún dato sin origen", () => {
  const VALUES = sampleProject().model.facts;
  const SINGLE = ["name", "description", "license", "existingReadme"] as const;
  const LISTS = Object.keys(VALUES).filter((key) => !(SINGLE as readonly string[]).includes(key));

  /** El valor de cada dato, para escribirlo en el estado que se prueba. */
  function sampleValue(key: (typeof SINGLE)[number]) {
    const fact = VALUES[key];
    if (fact.status === "found") return fact.value;
    if (fact.status === "conflict") return fact.options[0]?.value;
    return "x";
  }
  const at = () => {
    const name = sampleProject().model.facts.name;
    if (name.status !== "found") throw new Error("muestra cambiada");
    return name.sources[0];
  };
  const sources = (count: number) => Array.from({ length: count }, at);
  const set = (key: string, fact: unknown) => broken((p) => (p.model.facts[key] = fact));

  it("los datos sueltos y las listas son todos los del modelo", () => {
    expect(SINGLE.length + LISTS.length).toBe(Object.keys(VALUES).length);
    expect(LISTS).toHaveLength(9);
  });

  it.each(SINGLE)("%s: found necesita un origen y conflict, dos opciones", (key) => {
    const found = (count: number) =>
      set(key, { status: "found", value: sampleValue(key), sources: sources(count) });
    const conflict = (count: number) =>
      set(key, {
        status: "conflict",
        options: Array.from({ length: count }, () => ({ value: sampleValue(key), source: at() })),
      });
    expect(found(1).ok).toBe(true);
    expect(found(0)).toStrictEqual(INVALID);
    expect(conflict(2).ok).toBe(true);
    expect(conflict(1)).toStrictEqual(INVALID);
    expect(conflict(0)).toStrictEqual(INVALID);
  });

  it.each(LISTS)("%s: found necesita un elemento y cada elemento, un origen", (key) => {
    const fact = VALUES[key as keyof typeof VALUES];
    // Solo `packageManager` viene sin elementos en la muestra.
    const sample =
      fact.status === "found" && "items" in fact
        ? fact.items[0]?.value
        : { name: "pnpm", version: null };
    const item = (count: number) => ({ value: sample, sources: sources(count), conflict: false });
    const found = (...items: number[]) =>
      set(key, {
        status: "found",
        items: items.map(item),
      });
    expect(found(1).ok).toBe(true);
    expect(found(1, 2).ok).toBe(true);
    expect(found()).toStrictEqual(INVALID);
    expect(found(0)).toStrictEqual(INVALID);
    expect(found(1, 0)).toStrictEqual(INVALID);
    // En una lista el conflicto va en cada elemento, no en el dato entero.
    expect(set(key, { status: "conflict", options: [] })).toStrictEqual(INVALID);
    const flagless = { value: sample, sources: sources(1) };
    expect(set(key, { status: "found", items: [flagless] })).toStrictEqual(INVALID);
    const shared = { status: "found", value: [sample], sources: sources(1) };
    expect(set(key, shared)).toStrictEqual(INVALID);
  });
});

describe("unsafe-path", () => {
  it("se lee un diagnóstico sin at con la ruta rechazada en params", () => {
    const project = sampleProject();
    project.model.diagnostics = [
      { severity: "warning", code: "unsafe-path", params: { path: "../../x" }, at: null },
    ];
    expect(readStoredProject(project)).toStrictEqual({ ok: true, project });
  });
});

describe("R7 de la 3.7: lo guardado antes de las rutas `WEBSOCKET`", () => {
  it("se abre igual, y uno nuevo también, con la misma versión del modelo", () => {
    expect(MODEL_VERSION).toBe(1);
    // La muestra solo lleva los métodos de antes.
    const before = sampleProject();
    expect(before.model.endpoints.map(({ method }) => method)).not.toContain("WEBSOCKET");
    expect(readStoredProject(JSON.parse(JSON.stringify(before)))).toStrictEqual({
      ok: true,
      project: before,
    });
    const after = sampleProject();
    const [first] = after.model.endpoints;
    if (first) first.method = "WEBSOCKET";
    expect(readStoredProject(JSON.parse(JSON.stringify(after)))).toStrictEqual({
      ok: true,
      project: after,
    });
  });
});

describe("R1 de la 2.1: lo guardado antes", () => {
  it("se abre con sus hechos como missing, con la misma versión del modelo", () => {
    const project = sampleProject();
    const missing = { status: "missing" as const, lookedIn: [] };
    project.model.facts = Object.fromEntries(
      Object.keys(project.model.facts).map((key) => [key, missing]),
    ) as unknown as StoredProject["model"]["facts"];
    expect(MODEL_VERSION).toBe(1);
    expect(readStoredProject(JSON.parse(JSON.stringify(project)))).toStrictEqual({
      ok: true,
      project,
    });
  });
});
