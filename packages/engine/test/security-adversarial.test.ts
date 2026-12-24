// R19 a R24 de la 1.5: lo que se escapa y lo que se tapa de más.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { redactSecrets, redactSymbol } from "../src";
import { extract, find } from "./adapter-helpers";

const redacted = (text: string) => redactSecrets(text).text;

describe("R21: `.env` con BOM", () => {
  it.each([
    ["\uFEFFPASSWORD=abc123", "\uFEFFPASSWORD=***"],
    ["\uFEFFDB_PASSWORD=abc123\r\nX=1", "\uFEFFDB_PASSWORD=***\r\nX=1"],
    ["\uFEFFpassword: abc123", "\uFEFFpassword: ***"],
  ])("R21 y R23: la primera línea de %j", (text, expected) => {
    expect(redacted(text)).toBe(expected);
  });
});

describe("R21: `.env` con signos en el valor", () => {
  it.each(["ab;cd123", "ab(cd)123", "abc,def123", "a{b}c123", "ab[1]cd9", "ab<cd>123", "ab|cd123"])(
    "R21: DB_PASSWORD=%s",
    (value) => {
      expect(redacted(`DB_PASSWORD=${value}\nX=1`)).toBe("DB_PASSWORD=***\nX=1");
    },
  );

  it("R21: con un comentario detrás de un tabulador", () => {
    expect(redacted("DB_PASSWORD=abc123\t# local")).toBe("DB_PASSWORD=***\t# local");
  });

  it("R21: una lista de `environment` entre comillas, en YAML", () => {
    expect(redacted('  - "POSTGRES_PASSWORD=abc123"')).toBe('  - "POSTGRES_PASSWORD=***"');
  });
});

describe("R20: cadenas de conexión", () => {
  it.each([
    [
      "sin comillas, al final de la línea de un `.env`",
      "CONN=Server=db;User=sa;Password=Pa55w0rd",
      "CONN=Server=db;User=sa;Password=***",
    ],
    [
      "con la clave en minúsculas",
      '"Server=db;User=sa;password=Pa55w0rd;"',
      '"Server=db;User=sa;password=***;"',
    ],
  ])("R20: %s", (_, text, expected) => {
    expect(redacted(text)).toBe(expected);
  });
});

describe("R21: el valor en otra línea o detrás de un respaldo", () => {
  it.each([
    ["partido por el formateador", 'const apiKey =\n  "abc123def456";', 'const apiKey =\n  "***";'],
    [
      "respaldo con `||`",
      'const password = process.env.PASSWORD || "hunter2!";',
      'const password = process.env.PASSWORD || "***";',
    ],
    [
      "respaldo con `??`",
      'const secret = process.env.SECRET ?? "hunter2!";',
      'const secret = process.env.SECRET ?? "***";',
    ],
  ])("R21: %s", (_, text, expected) => {
    expect(redacted(text)).toBe(expected);
  });
});

describe("R19: PEM en JSON con las barras escapadas", () => {
  it("R19: ninguna línea de la clave queda a la vista", () => {
    const begin = "-----BEGIN " + "PRIVATE KEY-----";
    const end = "-----END " + "PRIVATE KEY-----";
    const line = "MIIEvQIBADANBgkqhk\\/iG9w0BAQEF";
    expect(redacted(`{"k": "${begin}\\n${line}\\n${end}\\n"}`)).toBe(
      `{"k": "${begin}\\n***\\n${end}\\n"}`,
    );
  });
});

describe("R22: lo que se tapa sin ser un secreto", () => {
  it.each([
    '"jsonwebtoken": "9.0.2",',
    '"@types/jsonwebtoken": "~9.0.7"',
    "  secret: Buffer\n  other: string",
    "  secret: Uint8Array",
    "  token: bigint",
  ])("R22: %j", (text) => {
    expect(redactSecrets(text)).toEqual({ text, count: 0 });
  });
});

describe("R24: el nombre de un parámetro desestructurado", () => {
  it("R24: no queda el valor por defecto escrito en el nombre", async () => {
    const source = 'export function login({ password = "hunter2!" }: Options) {}';
    const { hashText, ...symbol } = find(await extract(source), "login");
    expect(JSON.stringify(redactSymbol(symbol).value)).not.toContain("hunter2");
  });
});

describe("R23: propiedad con más formas", () => {
  const key = `ghp_${"a1".repeat(18)}`;
  const piece = fc.oneof(
    fc.constantFrom(key, `sk-${"a1".repeat(12)}`, "password", "token", "apiKey", "abc123"),
    fc.constantFrom("Password=", "AccountKey=", "Bearer ", "://", "u:", "@", "h", "- ", "export "),
    fc.constantFrom("=", ":", " ", "\n", "\r\n", "\r", "\\n", '"', "'", "`", ";", "\\", "***"),
    fc.constantFrom(
      "-----BEGIN PRIVATE KEY-----",
      "-----END PRIVATE KEY-----",
      "MIIEvQIBADANBgkq",
      "|",
      "{",
      "}",
      "<",
      ">",
      "#",
      "$",
      "string",
    ),
    fc.string({ maxLength: 3 }),
  );

  it("R23: los saltos no cambian y tapar dos veces es como una", async () => {
    await fc.assert(
      fc.property(fc.array(piece, { maxLength: 30 }), (pieces) => {
        const text = pieces.join("");
        const once = redactSecrets(text);
        expect(redactSecrets(once.text)).toEqual({ text: once.text, count: 0 });
        expect(once.text.split("\n")).toHaveLength(text.split("\n").length);
        expect(once.text.split("\r")).toHaveLength(text.split("\r").length);
      }),
      { numRuns: 3_000 },
    );
  });
});
