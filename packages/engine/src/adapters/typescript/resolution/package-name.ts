// De qué paquete es un import (R15 de la 1.4).

/** `@a/b/c` es `c` dentro de `@a/b`. */
export function splitPackage(specifier: string): { name: string; rest: string } {
  const first = specifier.indexOf("/");
  const end = specifier.startsWith("@") && first >= 0 ? specifier.indexOf("/", first + 1) : first;
  if (end < 0) return { name: specifier, rest: "" };
  return { name: specifier.slice(0, end), rest: specifier.slice(end + 1) };
}

const PACKAGE = /^(?:@[\w.~-]+\/)?[\w-][\w.~-]*$/;
export const isPackageName = (name: string): boolean => name.length <= 214 && PACKAGE.test(name);

/** Los módulos de Node que se importan sin `node:`. */
const NODE_MODULES: ReadonlySet<string> = new Set(
  `assert async_hooks buffer child_process cluster console constants crypto dgram
  diagnostics_channel dns domain events fs http http2 https inspector module net os path perf_hooks
  process punycode querystring readline repl stream string_decoder sys timers tls trace_events tty
  url util v8 vm wasi worker_threads zlib`.split(/\s+/),
);
export const isNodeModule = (name: string): boolean => NODE_MODULES.has(name);

/** `https:`, `node:`, `data:`, `virtual:`… */
export const hasScheme = (specifier: string): boolean => /^[a-z][a-z\d+.-]*:/i.test(specifier);
