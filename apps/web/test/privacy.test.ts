/**
 * Lo que `/privacidad` afirma y se puede comprobar mirando el código: por dónde se sale a la red y
 * qué puede guardar el servidor.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";

const src = fileURLToPath(new URL("../src/", import.meta.url));
const files = readdirSync(src, { recursive: true, encoding: "utf8" })
  .filter((file) => /\.tsx?$/.test(file))
  .map((file) => ({
    file: file.split(path.sep).join("/"),
    text: readFileSync(path.join(src, file), "utf8"),
  }));
const using = (pattern: RegExp) =>
  files.filter(({ text }) => pattern.test(text)).map((f) => f.file);

describe("privacy claims", () => {
  it("R6 the app only goes to the network from three places", () => {
    // El ejemplo y `/api/repo`, las gramáticas y la salida del servidor a GitHub.
    expect(using(/\bfetch\(/).sort()).toEqual([
      "input/sources.ts",
      "server/outbound.ts",
      "worker/grammar-host.ts",
    ]);
    expect(using(/XMLHttpRequest|sendBeacon|new WebSocket|new EventSource|"use server"/)).toEqual(
      [],
    );
    expect(using(/document\.cookie|cookies\(\)/)).toEqual([]);
  });

  it("R6 the server has one route, and nothing to store files or projects with", () => {
    expect(files.map(({ file }) => file).filter((file) => file.endsWith("/route.ts"))).toEqual([
      "app/api/repo/route.ts",
    ]);
    const server = files.filter(({ file }) => file.startsWith("server/") || file.includes("api/"));
    for (const { file, text } of server) {
      expect([file, /node:fs|node:sqlite|from "fs|indexedDB|writeFile/.test(text)]).toEqual([
        file,
        false,
      ]);
    }
  });

  it("R6 the server writes one log line and only from the repo route", () => {
    expect(using(/console\./)).toEqual(["app/api/repo/route.ts"]);
  });

  it("R6 the address limit counts the last 10 minutes", async () => {
    const created = vi.fn(() => ({ acquire: () => ({ ok: false, retryAfter: 1 }) }));
    vi.doMock("../src/server/rate-limit", () => ({ createRateLimit: created }));
    await import("../src/app/api/repo/route");

    expect(created).toHaveBeenCalledWith(expect.objectContaining({ windowMs: 10 * 60_000 }));
  });
});
