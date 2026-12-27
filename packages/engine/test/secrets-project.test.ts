// R8, R9 y R10 de la 3.6 con `analyzeProject`, en los cuatro lenguajes: tapar no cambia lo que se
// encuentra, una clave partida cuenta como una y nada sale por la exportación, el README ni el
// Markdown copiado.
import { describe, expect, it } from "vitest";
import {
  buildReadme,
  createSectionRenderer,
  type ProjectModel,
  redactSecrets,
  type StoredProject,
} from "../src";
import { analyze } from "./analyze-helpers";
import { pages } from "./export-helpers";
import { KNOWN, RANDOM } from "./secrets-helpers";

const [sk, proj, tail] = KNOWN.openai;
const [akia, aws] = KNOWN.aws;

type Secrets = (value: string) => string;

/** Cada proyecto, escrito dos veces: con claves y con otros textos en su sitio. */
const PROJECTS: [string, string, (value: Secrets) => string][] = [
  [
    "TypeScript",
    "a.ts",
    (s) => `import express from "express";
import { helper } from "./helper";
const app = express();

/** Entra. Ejemplo: docker run -e PASSWORD=${s("hunter2a")} app */
export function login(passwords = ["${s("hunter2b")}", "${s("hunter2c")}"]) {
  return helper(passwords);
}

export const config = { apiKey: process.env.KEY || "${s("hunter2d")}" };
export const openai = "${s(sk)}${s(proj)}" + "${s(tail)}";
export const random = "${s(RANDOM.mixed)}";
export const url = "https://a.test/v1?api_key=${s("hunter2e")}";

app.get("/cb/:token", login);
app.post("/login", login);
`,
  ],
  [
    "Python",
    "a.py",
    (s) => `from flask import Flask
from .helper import helper

app = Flask(__name__)


@app.route("/login", methods=["POST"])
def login(passwords=["${s("hunter2b")}", "${s("hunter2c")}"], token=lambda: "${s("hunter2d")}"):
    """Entra con curl -u admin:${s("hunter2a")} http://x"""
    return helper(passwords, auth=("admin", "${s("hunter2e")}"))


OPENAI = "${s(sk)}${s(proj)}" "${s(tail)}"
RANDOM = "${s(RANDOM.mixed)}"
`,
  ],
  [
    "JavaScript",
    "a.js",
    (s) => `import express from "express";
const app = express();

/** Usa Authorization: Basic ${s("dXNlcjpwYXNz")} */
export function login(password = debug ? "${s("hunter2a")}" : "${s("hunter2b")}") {
  return password;
}

export const key = "${s(akia)}" + "${s(aws)}";

app.get("/login", login);
`,
  ],
  [
    "C#",
    "A.cs",
    (s) => `using Microsoft.AspNetCore.Mvc;

namespace App;

/// <summary>curl -H "X-Api-Key: ${s("hunter2a")}" https://a.test</summary>
[ApiController]
[Route("api/users")]
public class UsersController : ControllerBase
{
    public const string Key = "${s(sk)}${s(proj)}" + "${s(tail)}";

    [HttpGet("{token}")]
    public string Get(string token, string password = "${s("hunter2b")}" + "${s("hunter2c")}")
    {
        var c = new NetworkCredential("admin", "${s("hunter2d")}");
        return Help(password, c);
    }

    private string Help(string a, object b) => a;
}
`,
  ],
];

/** Otro texto del mismo largo que no es una clave. */
const harmless = (value: string) => "x".repeat(value.length);

const shape = (model: ProjectModel) => ({
  symbols: model.symbols.map(({ id, name, qualifiedName, kind, span }) => ({
    id,
    name,
    qualifiedName,
    kind,
    span,
  })),
  relations: model.relations.map(({ kind, from, at }) => ({ kind, from, at })),
  endpoints: model.endpoints.map(({ method, path, handlerId, at }) => ({
    method,
    path,
    handlerId,
    at,
  })),
  statuses: model.files.map(({ status }) => status),
});

describe.each(PROJECTS)("%s", (_, path, source) => {
  const secrets: string[] = [];
  const withKeys = source((value) => {
    secrets.push(value);
    return value;
  });
  const without = source(harmless);
  const files = (text: string) => ({ [path]: text, "helper.ts": "export function helper() {}" });
  /** Los trozos que solos no dicen nada no se buscan. */
  const searched = () => secrets.filter((value) => value.length > 6);

  const everything = (project: StoredProject) => {
    const render = createSectionRenderer(project.model);
    const sections = [
      ...project.model.modules.map((module) => render({ module: module.path })),
      ...project.model.symbols.map(({ id }) => render({ symbol: id })),
    ];
    const readme = buildReadme(project.model, "complete");
    return [
      JSON.stringify(project.model),
      ...pages(project).values(),
      JSON.stringify(readme),
      ...sections,
    ].join("\n");
  };

  it("R10: con y sin claves sale lo mismo", async () => {
    const [a, b] = [await analyze(files(withKeys)), await analyze(files(without))];
    expect(shape(a.model)).toEqual(shape(b.model));
    expect(a.model.symbols.length).toBeGreaterThan(0);
  });

  it("R8: ninguna clave llega al modelo, al zip, al README ni a lo copiado", async () => {
    const project = await analyze(files(withKeys));
    const shown = everything(project);
    expect(searched().filter((value) => shown.includes(value))).toEqual([]);
    expect(project.sources[0]?.[1]).toBe(withKeys);
    expect(project.model.diagnostics.map(({ code }) => code)).toContain("secret-redacted");
  });

  it("R8: `redactSecrets` sobre el texto suelto tampoco las deja", () => {
    const { text } = redactSecrets(withKeys, { extended: path.endsWith(".cs") });
    expect(searched().filter((value) => text.includes(value))).toEqual([]);
    expect(text.split("\n")).toHaveLength(withKeys.split("\n").length);
  });
});

describe("R9: una clave partida cuenta como una", () => {
  const count = async (files: Record<string, string>) => {
    const { model } = await analyze(files);
    const found = model.diagnostics.find(({ code }) => code === "secret-redacted");
    return found?.params.count ?? 0;
  };
  const begin = `-----BEGIN ${"PRIVATE"} KEY-----`;
  const end = `-----END ${"PRIVATE"} KEY-----`;
  const line = "MIIEvQIBADANBgkqhkiG9w0BAQEF".repeat(2);

  it.each([
    [
      "formato conocido sin nombre",
      "a.ts",
      `export function f(a = "${sk}${proj}${tail}") {}`,
      `export function f(a = "${sk}${proj}" + "${tail}") {}`,
    ],
    [
      "con nombre de clave",
      "a.ts",
      'export function f(password = "hunter2!more") {}',
      'export function f(password = "hunter2!" + "more") {}',
    ],
    [
      "en un valor por defecto",
      "a.py",
      'def f(password="hunter2!more"):\n    pass\n',
      'def f(password="hunter2!" "more"):\n    pass\n',
    ],
    [
      "con `join`",
      "a.ts",
      'export function f(password = ["hunter2!more"]) {}',
      'export function f(password = ["hun", "ter2!", "more"].join("")) {}',
    ],
    [
      "PEM sumada línea a línea",
      "a.ts",
      `export function f(a = "${begin}\\n${line}\\n${end}") {}`,
      `export function f(a = "${begin}\\n" + "${line}\\n" + "${end}") {}`,
    ],
  ])("R9: %s", async (_, path, whole, split) => {
    const expected = await count({ [path]: whole });
    expect(expected).toBeGreaterThan(0);
    expect(await count({ [path]: split })).toBe(expected);
  });
});

// Las formas de la 3.8, en los cuatro lenguajes y en un proyecto entero.
const later: [string, string, (value: Secrets) => string][] = [
  [
    "TypeScript",
    "a.ts",
    (s) => `import express from "express";
const app = express();

/** app --password ${s("Zq7option1")} */
export function login(password: string, req: express.Request) {
  if (password === "${s("Zq7compared1")}") return true;
  if (req.header("x-api-key") !== "${s("Zq7header001")}") return false;
  req.headers.set("x-api-key", "${s("Zq7argument1")}");
  setPassword("${s("Zq7function1")}");
  return spawn("mysql", ["-u", "root", "-p${s("Zq7command01")}"]);
}

export const password2 = "${s("Zq7numbered1")}";
export const config = \`
passwords:
  - ${s("Zq7yamlline1")}
<password>${s("Zq7element01")}</password>
host=db user=ada password=${s("Zq7connect01")}
\`;

app.post("/login", login);
`,
  ],
  [
    "Python",
    "a.py",
    (s) => `from flask import Flask
from requests.auth import HTTPDigestAuth

app = Flask(__name__)


@app.route("/login", methods=["POST"])
def login(password, request):
    """mysql -u root -p${s("Zq7command02")} shop"""
    if password == "${s("Zq7compared2")}":
        return True
    request.headers.set("x-api-key", "${s("Zq7argument2")}")
    return HTTPDigestAuth("ada", "${s("Zq7digest002")}")


API_KEY_1 = "${s("Zq7numbered2")}"
ARGS = ["app", "--password", "${s("Zq7listed002")}"]
CONFIG = """
password: |
  ${s("Zq7block0002")}
"""
`,
  ],
  [
    "JavaScript",
    "a.js",
    (s) => `import express from "express";
const app = express();

export function login(form, password) {
  form.append("password", "${s("Zq7argument3")}");
  return password === "${s("Zq7compared3")}";
}

export const password2 = "${s("Zq7numbered3")}";
export const run = ["sshpass", "-p", "${s("Zq7command03")}", "ssh", "a@b"];

app.get("/login", login);
`,
  ],
  [
    "C#",
    "A.cs",
    (s) => `using Microsoft.AspNetCore.Mvc;

namespace App;

[ApiController]
[Route("api/users")]
public class UsersController : ControllerBase
{
    public const string Password2 = "${s("Zq7numbered4")}";

    [HttpGet("{id}")]
    public bool Get(string id, string password)
    {
        NetworkCredential c = new("ada", "${s("Zq7digest004")}");
        var d = new Dictionary<string, string> { { "password", "${s("Zq7diction04")}" } };
        return password.Equals("${s("Zq7compared4")}");
    }
}
`,
  ],
];

describe.each(later)("R12 de la 3.8 en %s", (_, path, source) => {
  const secrets: string[] = [];
  const withKeys = source((value) => {
    secrets.push(value);
    return value;
  });
  const files = (text: string) => ({ [path]: text });

  it("R12 de la 3.8: con y sin claves salen los mismos símbolos, relaciones y endpoints", async () => {
    const [a, b] = [await analyze(files(withKeys)), await analyze(files(source(harmless)))];
    expect(shape(a.model)).toEqual(shape(b.model));
    expect(a.model.symbols.length).toBeGreaterThan(0);
  });

  it("R12 de la 3.8: ninguna clave llega al modelo ni a lo exportado", async () => {
    const project = await analyze(files(withKeys));
    const shown = [JSON.stringify(project.model), ...pages(project).values()].join("\n");
    expect(secrets.filter((value) => shown.includes(value))).toEqual([]);
  });

  it("R12 de la 3.8: en el texto suelto tampoco quedan, y no se mueven líneas", () => {
    const { text } = redactSecrets(withKeys, { extended: path.endsWith(".cs") });
    expect(secrets.filter((value) => text.includes(value))).toEqual([]);
    expect(text.split("\n")).toHaveLength(withKeys.split("\n").length);
  });
});

describe("R11 de la 3.8: en la firma, un identificador sin comillas se queda", () => {
  const word = ["default", "password"].join("");
  const type = ["Default", "Password"].join("");

  it.each([
    ["a.py", `class User:\n    password: ${word}\n`, word],
    ["b.py", `class User:\n    password: ${type}\n\n\ndef f(password=${word}):\n    pass\n`, type],
    ["a.ts", `export interface User {\n  password: ${type};\n}\n`, type],
    ["b.ts", `export class User {\n  password: ${type} = build();\n}\n`, type],
    ["c.ts", `export const c = {\n  user: dbuser,\n  password: ${word}\n};\n`, "const c"],
  ])("R11 de la 3.8: %s", async (path, source, expected) => {
    const { model } = await analyze({ [path]: source });
    const shown = JSON.stringify(model.symbols);
    expect(shown).toContain(expected);
    expect(shown).not.toContain("***");
    expect(model.diagnostics.map(({ code }) => code)).not.toContain("secret-redacted");
  });
});
