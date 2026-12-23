// Ejecuta el motor fuera de Vitest, en un proceso que se puede matar: un bucle síncrono dentro del
// wasm no lo corta ningún tiempo máximo de Vitest.
// Uso: node [--stack-size=N] child-engine.mjs <sizes|range> <main|worker>
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { isMainThread, Worker } from "node:worker_threads";

const [, , scenario, where] = process.argv;

if (where === "worker" && isMainThread) {
  const worker = new Worker(new URL(import.meta.url), {
    argv: process.argv.slice(2),
    // Poca pila de JavaScript, para que se agote antes que la memoria. Con mucha menos, Node cae.
    resourceLimits: { stackSizeMb: scenario === "range" ? 0.5 : 4 },
  });
  worker.on("error", (error) => {
    console.log(error.stack);
    process.exitCode = 1;
  });
} else {
  // Node quita los tipos, pero no completa las extensiones que omite `src`.
  registerHooks({
    resolve(specifier, context, next) {
      if (specifier.startsWith(".") && context.parentURL?.includes("/packages/engine/")) {
        for (const suffix of [".ts", "/index.ts"]) {
          const url = new URL(specifier + suffix, context.parentURL);
          if (existsSync(url)) return next(url.href, context);
        }
      }
      return next(specifier, context);
    },
  });
  // Emscripten escribe `Aborted()` al abortar.
  console.error = () => {};
  const { createCodeParser } = await import("../src/index.ts");
  const { FIXTURES, nodeHost, readFixture } = await import("./node-host.ts");

  const parser = createCodeParser(nodeHost);
  const parse = (grammar, source) =>
    parser.parse(
      {
        source,
        grammar,
        timeLimitMs: 10_000,
        signal: { aborted: false },
        now: () => performance.now(),
      },
      (tree) => ({ hasError: tree.rootNode.hasError, shape: tree.rootNode.toString() }),
    );

  // El fallo depende de qué hay cargado: primero las cinco gramáticas.
  const controls = [];
  for (const [grammar, file] of FIXTURES) {
    const source = readFixture(file);
    controls.push({ grammar, source, expected: JSON.stringify(await parse(grammar, source)) });
  }

  if (scenario === "sizes") {
    const wrong = [];
    for (let times = 2034; times <= 2050; times++) {
      const result = await parse("javascript", ";!".repeat(times));
      if (result.status !== "parsed" || !result.value.hasError) wrong.push(`${times}`);
      for (const { grammar, source, expected } of controls) {
        if (JSON.stringify(await parse(grammar, source)) !== expected) {
          wrong.push(`${times}:${grammar}`);
        }
      }
    }
    console.log(JSON.stringify({ wrong }));
  } else {
    const result = await parse("javascript", ";!".repeat(5000));
    const next = await parse("python", "a = 1").catch((error) => error.name);
    console.log(JSON.stringify({ status: result.status, cause: result.cause?.name, next }));
  }
}
