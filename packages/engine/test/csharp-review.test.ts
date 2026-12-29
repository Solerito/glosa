// C# (3.3): lo que salió al revisar, sin prueba todavía.
import { describe, expect, it } from "vitest";
import { redactSecrets } from "../src";
import { parseXmlDoc } from "../src/adapters/csharp/xml-doc";
import { extract, find, names } from "./adapter-helpers";
import { analyze } from "./analyze-helpers";

const cs = (source: string) => extract(source, "a.cs");
const codes = (result: { diagnostics: readonly { code: string }[] }) =>
  result.diagnostics.map(({ code }) => code);

describe("R5: solo se juntan miembros y sentencias completas", () => {
  const branches = (before: string, first: string, second: string, after: string) =>
    `${before}\n#if X\n${first}\n#else\n${second}\n#endif\n${after}`;

  // Juntas darían un error, o se llevarían algo: sale solo la primera.
  it.each([
    ["dos `else`", "class C { void F() { if (a) { }", "else { }", "else { }", "} void G() { } }"],
    [
      "un valor que sigue tras `#endif`",
      "class C { void F() { a();",
      "var a = new[] { 1 }",
      "var a = new[] { 2 }",
      "; } void G() { } }",
    ],
    [
      "un índice que sigue tras `#endif`",
      "class C { void F() { a();",
      "var a = b[0]",
      "var a = b[1]",
      "; } void G() { } }",
    ],
    [
      "una condición delante",
      "class C { void F() { if (a)",
      "return;",
      "throw null;",
      "} void G() { } }",
    ],
  ])("con %s, la primera y sin errores", async (_, before, first, second, after) => {
    const result = await cs(branches(before, first, second, after));
    expect(names(result)).toEqual(["C", "C.F", "C.G"]);
    expect(codes(result)).toEqual([]);
  });

  it.each([
    [
      "miembros tras un atributo",
      "class C { [A]",
      "void A() { }",
      "void B() { }",
      "}",
      ["C", "C.A", "C.B"],
    ],
    ["solo atributos", "class C {", "[A]", "[B]", "void F() { } }", ["C", "C.F"]],
    ["valores de un `enum`", "enum E { Z,", "A,", "B,", "}", ["E", "E.Z", "E.A", "E.B"]],
    [
      "sentencias tras un `case`",
      "class C { void F() { switch (a) { case 1:",
      "return;",
      "break;",
      "} } }",
      ["C", "C.F"],
    ],
    ["dos clases", "namespace N;", "class A { }", "class B { }", "", ["A", "B"]],
  ])("con %s, las dos", async (_, before, first, second, after, expected) => {
    const result = await cs(branches(before, first, second, after));
    expect(names(result)).toEqual(expected);
    expect(codes(result)).toEqual([]);
  });

  it.each([
    ['`@""""`', 'string q = @"""";'],
    ['`$@"""x"" y"`', 'string q = $@"""x"" y";'],
    ['`@$"""x"" y"`', 'string q = @$"""x"" y";'],
    ['`@"""x"" y"`', 'string q = @"""x"" y";'],
  ])("tras %s se siguen leyendo las ramas y los comentarios", async (_, field) => {
    const source = branches(
      `class C {\n${field}`,
      "void A() { }",
      "void B() { }",
      "/// Fin.\nvoid F() { } }",
    );
    const result = await cs(source);
    expect(names(result)).toEqual(["C", "C.q", "C.A", "C.B", "C.F"]);
    expect(find(result, "C.F").doc?.summary).toBe("Fin.");
  });
});

describe("`<br>` suelto", () => {
  it.each(["<br>", "</br>", "<br/>"])("`%s` es un salto y no estropea nada", (tag) => {
    const doc = parseXmlDoc(`<summary>uno${tag}dos</summary><returns>tres</returns>`);
    expect([doc.summary, doc.returns]).toEqual(["uno\ndos", "tres"]);
  });
});

describe("constructor principal", () => {
  const source = `/// <summary>Precio.</summary>
/// <param name="rate">El tipo.</param>
/// <param name="other">No es suyo.</param>
public class Price(decimal rate) { }`;

  it("los `<param>` de la clase pasan al constructor", async () => {
    const result = await cs(source);
    const [type, built] = result.symbols;
    expect(type?.doc?.params).toEqual([{ name: "other", text: "No es suyo." }]);
    expect(built?.doc?.params).toEqual([{ name: "rate", text: "El tipo." }]);
    expect(built?.doc?.summary).toBe("");
    expect(built?.doc?.span).toEqual(type?.doc?.span);
  });

  it("sin `<param>`, el constructor no tiene comentario", async () => {
    const result = await cs("/// Algo.\nclass C(int a) { }");
    expect(result.symbols[1]?.doc).toBeNull();
  });

  it("los de un `record` se quedan en él: describen sus propiedades", async () => {
    const result = await cs('/// <param name="A">a</param>\nrecord R(int A);');
    expect(find(result, "R").doc?.params).toEqual([{ name: "A", text: "a" }]);
  });
});

describe("claves: lo de más y lo de menos", () => {
  it.each([
    // Concatenaciones con comillas escapadas.
    String.raw`"password=\""+escapeHtml(user.pwd)+"\""`,
    String.raw`var a = "token=\""+getToken()+"\"";`,
    String.raw`x = "password = \""+GetPassword(1)+"\";"`,
    // Atributos que no hablan de claves, y nombres de cabecera.
    '[Author(Key = "jsmith01")]',
    '[ApiKey("X-Api-Key")]',
    '[Authorize("Policy12")]',
    '[ApiKey("ab1")]',
    // Código, no cadenas de conexión.
    "var guid=a;pwd=readPassword();",
    "var x = new C { Server = server; Password = password; };",
    "var guid = a; Password = secretValue1;",
  ])("no tapa nada en %s", (written) => {
    expect(redactSecrets(written)).toEqual({ text: written, count: 0 });
  });

  it.each([
    ['[ApiKey("abc123def456")]', '[ApiKey("***")]'],
    ['[My.ApiKeyAuth("abc123def456", 2)]', '[My.ApiKeyAuth("***", 2)]'],
    ['[A, ServiceApiKeyAttribute(@"abc123def456")]', '[A, ServiceApiKeyAttribute(@"***")]'],
    ['[Authorize(Key = "Zq7k3y99")]', '[Authorize(Key = "***")]'],
    ['"Password = Zq7k3y; Server=db"', '"Password = ***; Server=db"'],
    ['"Pwd =Zq7k3y ;Data Source=x"', '"Pwd =*** ;Data Source=x"'],
    ['"Server=db; Password = Zq7(k)3y"', '"Server=db; Password = ***"'],
  ])("tapa la de %s", (written, masked) => {
    expect(redactSecrets(written).text).toBe(masked);
  });
});

describe("claves: lo que se aprende de C# no cambia lo demás", () => {
  const forms = [
    'errors.config["password"] ?? "Obligatorio"',
    'const a = config["password"] || "Obligatorio";',
    '[Auth(Key = "Zq7k3y99")]',
    '[ApiKey("abc123def456")]',
    'password = $"Zq7k3y99"',
    'GetEnvironmentVariable("PASSWORD") ?? "Zq7k3y99"',
  ];

  it.each(["a.ts", "a.js", "a.py"])("en %s no se tapa ninguna de estas formas", async (path) => {
    // En comentarios de documentación, que es texto que llega al modelo.
    const source = forms.map((line, i) =>
      path === "a.py"
        ? `def f${i}():\n    '''${line}'''\n    pass`
        : `/** ${line} */\nexport function f${i}() {}`,
    );
    const { model } = await analyze({ [path]: `${source.join("\n")}\n` });
    expect(codes(model)).not.toContain("secret-redacted");
  });

  it("se le puede pedir que solo use lo común", () => {
    for (const line of forms) {
      expect(redactSecrets(line, { extended: false }).text, line).toBe(line);
    }
  });

  // Cambiado por la 3.10 (R1): la clave se tapa esté donde esté en la línea, en todos los lenguajes.
  it("una cadena de conexión en un comentario se tapa también fuera de C#", async () => {
    const line = '"Server=db; Password = Zq7k3y99"';
    const { model } = await analyze({ "a.ts": `/** ${line} */\nexport function f() {}\n` });
    expect(codes(model)).toContain("secret-redacted");
    expect(JSON.stringify(model)).not.toContain("Zq7k3y99");
    expect(redactSecrets(line, { extended: false }).text).toBe('"Server=db; Password = ***"');
  });

  it("en un `.cs` sí", async () => {
    const { model } = await analyze({
      "a.cs": 'class C { [Auth(Key = "Zq7k3y99")] void F() { } }',
    });
    expect(codes(model)).toContain("secret-redacted");
    expect(JSON.stringify(model)).not.toContain("Zq7k3y99");
  });
});
