// biome-ignore-all lint/suspicious/noTemplateCurlyInString: son plantillas del código analizado
// Intentos de romper la 3.6: formas de escribir una clave que la especificación pide tapar, y
// código corriente que no se tiene que tocar. Lo marcado con «…» se tiene que tapar.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { buildReadme, createSectionRenderer, redactSecrets, type StoredProject } from "../src";
import { analyze } from "./analyze-helpers";
import { pages } from "./export-helpers";
import { expectKept, expectMasked, KNOWN, masked, written } from "./secrets-helpers";

const [akia, aws] = KNOWN.aws;

const everything = (project: StoredProject) => {
  const render = createSectionRenderer(project.model);
  return [
    JSON.stringify(project.model),
    ...pages(project).values(),
    JSON.stringify(buildReadme(project.model, "complete")),
    ...project.model.symbols.map(({ id }) => render({ symbol: id })),
    ...project.model.modules.map((module) => render({ module: module.path })),
  ].join("\n");
};

describe("R1: las dos ramas, sea cual sea la condición", () => {
  it.each([
    'const password = n > 1 ? "«pr0d-pass»" : "«d3v-pass»";',
    'const password = a.length >= 2 ? "«pr0d-pass»" : "«d3v-pass»";',
    'const password = x instanceof Foo ? "«pr0d-pass»" : "«d3v-pass»";',
    'const password = a % 2 ? "«pr0d-pass»" : "«d3v-pass»";',
    'password = "«pr0d-pass»" if len(x) > 0 else "«d3v-pass»"',
  ])("R1: %j", (marked) => {
    expectMasked(marked, 2);
  });

  it.each([
    'password = "" if len(x) > 0 else "«hunter2!»"',
    'password = sys.argv[1] if len(sys.argv) > 1 else "«hunter2!»"',
    'string password = args.Length > 0 ? args[0] : "«hunter2!»";',
    'const password = count - 1 || "«hunter2!»";',
    'password = 0 or "«hunter2!»"',
  ])("R1: la única rama escrita, %j", (marked) => {
    expectMasked(marked, 1);
  });

  it("R1: propiedad, con cualquier comparación delante", async () => {
    const operator = fc.constantFrom("==", "!=", ">", "<", ">=", "<=", "-", "*", "%");
    await fc.assert(
      fc.property(operator, (sign) => {
        const marked = `const password = a ${sign} 1 ? "«pr0d-pass»" : "«d3v-pass»";`;
        expect(redactSecrets(written(marked)).text).toBe(masked(marked));
      }),
    );
  });

  it("R1: condicionales encadenados, todas las ramas", () => {
    const branches = Array.from({ length: 12 }, (_, i) => `e === ${i} ? "«s3cr3t-${i}x»" : `);
    expectMasked(`const password = ${branches.join("")}"«l4st-0ne»";`, 13);
  });
});

describe("R1 y R4: propiedades y colecciones de C#", () => {
  it.each([
    'public string Password { get; set; } = "«hunter2!»";',
    'public static string ApiKey { get; } = "«hunter2!»";',
    'public string Password { get; init; } = "«hunter2!»";',
    'var passwords = new List<string>\n{\n    "«hunter2!»",\n};',
    'var passwords = new List<string>\r\n{\r\n    "«hunter2!»",\r\n};',
    'var passwords = new Dictionary<string, string>\n{\n    ["admin"] = "«hunter2!»",\n};',
  ])("R1: %j", (marked) => {
    expectMasked(marked, 1, [true]);
  });
});

describe("R1: entre el signo y el valor", () => {
  it.each([
    'const password = /* prod */ "«hunter2!»";',
    'const password = // la de siempre\n  "«hunter2!»";',
    'password = \\\n    "«hunter2!»"',
    'password = \\\r\n    "«hunter2!»"',
    'password ??= "«hunter2!»";',
    'password ||= "«hunter2!»";',
    'config["password"] ??= "«hunter2!»";',
  ])("R1: %j", (marked) => {
    expectMasked(marked, 1);
  });
});

describe("R1: un texto fijo sumado a una variable", () => {
  it.each([
    'password = "«hunter»" + str(year)',
    'const password = "«Summer»" + year;',
    'password = prefix + "«letmein»"',
  ])("R1 y R13: %j", (marked) => {
    expectMasked(marked, 1);
  });
});

describe("R2: trozos seguidos con algo en medio que no es código", () => {
  it.each([
    `k = "«${akia}»" + /* parte */ "«${aws}»"`,
    `k = "«${akia}»" + // parte\n "«${aws}»"`,
    `k = ("«${akia}»"  # parte\n     "«${aws}»")`,
    `k = "«${akia}»" \\\n "«${aws}»"`,
    `k = "«${akia}»" + \\\n "«${aws}»"`,
  ])("R2: %j", (marked) => {
    expectMasked(marked, 1);
  });
});

describe("R14: otras formas de escribir la misma orden o petición", () => {
  it.each([
    "curl -u admin:'«hunter2!»' https://a.test",
    'curl -u admin:"«hunter2!»" https://a.test',
    'curl -u "admin":"«hunter2!»" https://a.test',
    'curl -u "mi usuario:«hunter2!»" https://a.test',
    'h.Authorization = new AuthenticationHeaderValue("Basic", "«dXNlcjpwYXNz»");',
    'c = "curl -H \\"X-Api-Key: «k3y-v4lue»; v=1\\" x"',
    'u = "https://a.test/#access_token=«k3y-v4lue»"',
  ])("R14: %j", (marked) => {
    expectMasked(marked, 1);
  });
});

describe("R1 y R13: las dos ramas de un condicional se tapan, parezcan lo que parezcan", () => {
  it("R1 y R13: tras un nombre de clave, también en una propiedad", () => {
    expectMasked('password: hasError ? "«input-error-2»" : "«input-ok-2»",', 2);
  });
});

describe("R6 y R7: código corriente que antes no se tocaba", () => {
  it.each([
    'password: t("form.password1"),',
    'const secret = useTranslations("settings.api2");',
    'const password = cn("border-red-500", "text-sm");',
    "password: Mapped[str] = mapped_column('pwd_hash_v2')",
    'password: yup.string().min(8, "min_8_chars"),',
  ])("R6: %j", (text) => {
    expectKept(text);
  });

  it.each([
    'const hint = "max_token: 4096";',
    'log("num_tokens: 1200")',
    'log("x-csrf-token: missing")',
  ])("R7: una cuenta o un mensaje dentro de una cadena, %j", (text) => {
    expectKept(text);
  });

  it("R5: en JavaScript, la suma de detrás de una comilla escapada se queda", () => {
    const text = 'const s = "password=\\"" + escapeHtml(user.pwd) + "\\"";';
    expect(redactSecrets(text, { extended: false }).text).toContain("escapeHtml(user.pwd)");
  });

  it.each([
    `"contentHash": "${"wJalr9XUtnF3EMI7K7MDENG+bPxRfiCY".repeat(2)}=="`,
    `content-hash = "${"9f8c2a71b3e64d05a1c7f2839e0b6d4c".repeat(2)}"`,
  ])("R12: la suma de comprobación de un archivo de paquetes, %j", (text) => {
    expectKept(text);
  });
});

describe("R19 a R23 de la 1.5: lo que `main` tapaba se sigue tapando", () => {
  it.each(["password := «c2VjcmV0MTI=»\n[database]", "password: «c2VjcmV0MTI=»\n[database]"])(
    "R21 de la 1.5: %j",
    (marked) => {
      expectMasked(marked, 1);
    },
  );
});

describe("R8: nada de esto llega al modelo ni a lo exportado", () => {
  it.each([
    [
      "TypeScript",
      "a.ts",
      'export function f(password = n > 1 ? "hunter2!cond" : "") {\n  return password;\n}\n',
    ],
    [
      "Python",
      "a.py",
      'def f(password="" if len(x) > 0 else "hunter2!cond"):\n    return password\n',
    ],
  ])("R8 y R4: un valor por defecto condicional en %s", async (_, path, source) => {
    const project = await analyze({ [path]: source });
    expect(everything(project)).not.toContain("hunter2!cond");
  });

  it("R10: una ꙮ o ꙭ que ya estaba en el código se conserva y no cuenta como clave", async () => {
    const source = 'export function a\ua66eb(x = "\ua66d", password = "hunter2!cond") {}\n';
    const project = await analyze({ "a.ts": source });
    const [symbol] = project.model.symbols;
    expect(symbol?.name).toBe("a\ua66eb");
    expect(everything(project)).toContain('x = \\"\ua66d\\"');
    expect(everything(project)).not.toContain("hunter2!cond");
    // Se cuenta lo mismo que sin esas letras: solo la contraseña.
    const plain = await analyze({ "a.ts": source.replace("\ua66e", "").replace("\ua66d", "q") });
    expect(project.model.diagnostics).toEqual(plain.model.diagnostics);
  });
});

describe("lo que aguanta", () => {
  it.each([
    '\uFEFFpassword = ["«hunter2!»",\r\n  "«gu3st!!x»"]\r\n',
    'var passwords = new[] { ("«admin»", "«hunter2!»") };',
    'password = [lambda: "«hunter2!»", lambda x: x or "«gu3st!!x»"]',
  ])("R1: %j", (marked) => {
    expectMasked(marked, 2);
  });

  it.each([
    'password = "«hunter2\\"x!»"',
    'r = get(u, auth=HTTPBasicAuth(username="admin", password="«hunter2!»"))',
    'contraseña_password = "«cøntraseña-ñ1»"',
    'password: Annotated[str, Field(min_length=1)] = "«hunter2!»"',
  ])("R1 y R3: %j", (marked) => {
    expectMasked(marked, 1);
  });
});
