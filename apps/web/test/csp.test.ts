import { describe, expect, it } from "vitest";
import { buildDocumentCsp, STATIC_ASSET_CSP } from "../src/server/csp.ts";

function directives(csp: string): Map<string, string[]> {
  return new Map(
    csp.split("; ").map((directive) => {
      const [name = "", ...values] = directive.split(" ");
      return [name, values];
    }),
  );
}

describe("buildDocumentCsp", () => {
  it("builds the strict policy in production", () => {
    expect(buildDocumentCsp("abc", "production")).toBe(
      "default-src 'self'; script-src 'self' 'nonce-abc' 'strict-dynamic' 'wasm-unsafe-eval'; " +
        "style-src 'self' 'nonce-abc'; img-src 'self'; font-src 'self'; connect-src 'self'; " +
        "worker-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; " +
        "frame-ancestors 'none'",
    );
  });

  it.each(["production", "test", "", "Development", "development ", "dev", undefined])(
    "has no unsafe-eval nor unsafe-inline when NODE_ENV is %j",
    (nodeEnv) => {
      const csp = buildDocumentCsp("abc", nodeEnv);
      expect(csp).not.toContain("'unsafe-eval'");
      expect(csp).not.toContain("'unsafe-inline'");
      expect(csp).not.toContain("upgrade-insecure-requests");
    },
  );

  it("adds unsafe-eval only to scripts, only in development", () => {
    const development = directives(buildDocumentCsp("abc", "development"));
    const production = directives(buildDocumentCsp("abc", "production"));
    expect(development.get("script-src")).toContain("'unsafe-eval'");
    development.set(
      "script-src",
      (development.get("script-src") ?? []).filter((value) => value !== "'unsafe-eval'"),
    );
    expect(development).toEqual(production);
  });
});

describe("STATIC_ASSET_CSP", () => {
  it("lets a worker reach only its own origin", () => {
    expect(directives(STATIC_ASSET_CSP)).toEqual(
      new Map([
        ["default-src", ["'none'"]],
        ["connect-src", ["'self'"]],
        ["script-src", ["'self'", "'wasm-unsafe-eval'"]],
      ]),
    );
  });
});
