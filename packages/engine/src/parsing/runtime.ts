// El runtime de web-tree-sitter es global al módulo: su arranque, su memoria y su muerte también.
import { Parser } from "web-tree-sitter";
import type { GrammarHost } from "./grammar-host";

/** Páginas de wasm, de 64 KiB cada una. Las iniciales son las que pone Emscripten (32 MiB). */
const INITIAL_MEMORY_PAGES = 512;
/**
 * 512 MiB. Hay entradas de pocos KB que piden más de 2 GB; con tope, el runtime aborta antes de
 * agotar la pestaña. 1 MB de código corriente usa entre 32 y 80 MB, y un array de datos de 1 MB
 * llega a unos 240 MB.
 */
const MAXIMUM_MEMORY_PAGES = 8192;
/**
 * La pila de serie son 64 KiB pegados a los datos: con 4 KB de `;!` se desborda, los pisa y el
 * análisis se cuelga o sigue como si nada. tree-sitter libera recursivamente. Con 4 MiB, el motor
 * de JavaScript agota antes la suya y lanza `RangeError` sin que se toque la memoria.
 */
const STACK_BYTES = 4 * 1024 * 1024;

interface RuntimeExports {
  malloc?: (size: number) => number;
}
interface RuntimeImports {
  env?: { __stack_pointer?: { value: number } };
}
interface RuntimeInstance {
  exports: RuntimeExports;
}

// `lib: ["es2024"]` no declara `WebAssembly`: aquí va lo que se usa, sin declaraciones globales.
interface WasmApi {
  Memory: new (descriptor: { initial: number; maximum: number }) => object;
  Instance: new (module: object, imports: RuntimeImports) => RuntimeInstance;
  compile(bytes: Uint8Array): Promise<object>;
  RuntimeError: new () => Error;
}
// Se lee en cada uso, no al importar el módulo.
const wasm = () => (globalThis as unknown as { WebAssembly: WasmApi }).WebAssembly;

/** Las opciones de Emscripten que usamos: el `.d.ts` de web-tree-sitter no trae su tipo. */
interface RuntimeOptions {
  wasmMemory: object;
  instantiateWasm(
    imports: RuntimeImports,
    done: (instance: RuntimeInstance, module: object) => void,
  ): void;
}

/**
 * No arranca el analizador, sea cual sea la gramática. Se puede reintentar, salvo que otro código
 * haya llamado antes a `Parser.init`: web-tree-sitter solo arranca una vez.
 */
export class RuntimeLoadError extends Error {
  constructor(cause: unknown) {
    const detail = cause instanceof Error ? cause.message : String(cause);
    super(`No se ha podido arrancar el analizador: ${detail}`, { cause });
    this.name = "RuntimeLoadError";
  }
}

/**
 * El runtime ha quedado inservible en este proceso y no se puede reiniciar: hay que terminar el
 * worker y crear otro. El archivo pedido no se ha llegado a analizar.
 */
export class RuntimeCrashedError extends Error {
  constructor(cause: unknown) {
    super("El analizador ha dejado de funcionar: hay que crear otro worker.", { cause });
    this.name = "RuntimeCrashedError";
  }
}

let crash: { cause: unknown } | undefined;
// Dos `init` a la vez crearían dos runtimes.
let runtime: Promise<void> | undefined;

// web-tree-sitter libera con un `FinalizationRegistry` lo que se recoge sin `delete`, y sobre un
// runtime muerto eso lanza fuera de cualquier `try`. Guardándolos, no se recogen.
const abandoned: unknown[] = [];

export function abandon(...objects: unknown[]): void {
  abandoned.push(...objects);
}

export function markRuntimeCrashed(cause: unknown): void {
  crash ??= { cause };
}

export function runtimeCrash(): { cause: unknown } | undefined {
  return crash;
}

/** Se llama antes de tocar el wasm, también después de cada `await`. */
export function assertRuntimeAlive(): void {
  if (crash) throw new RuntimeCrashedError(crash.cause);
}

export function isWasmRuntimeError(error: unknown): boolean {
  return error instanceof wasm().RuntimeError;
}

async function startRuntime(host: GrammarHost): Promise<void> {
  // Se compila antes: `instantiateWasm` no propaga un rechazo y `init` esperaría para siempre.
  const { Memory, Instance, compile } = wasm();
  const compiled = await compile(await host.loadRuntime());

  let found: { pointer: { value: number }; malloc: (size: number) => number } | undefined;
  const options: RuntimeOptions = {
    // Memoria nueva en cada intento: un arranque fallido puede haber escrito en la anterior.
    wasmMemory: new Memory({ initial: INITIAL_MEMORY_PAGES, maximum: MAXIMUM_MEMORY_PAGES }),
    instantiateWasm(imports, done) {
      const instance = new Instance(compiled, imports);
      const pointer = imports.env?.__stack_pointer;
      const { malloc } = instance.exports;
      if (!pointer || !malloc) {
        throw new Error("esta versión de web-tree-sitter no expone `__stack_pointer` y `malloc`");
      }
      found = { pointer, malloc };
      done(instance, compiled);
    },
  };
  await Parser.init(options);

  // Sin pila propia no se sigue: la de serie corrompe la memoria.
  if (!found) throw new Error("web-tree-sitter ya estaba arrancado sin nuestra pila");
  const base = found.malloc(STACK_BYTES);
  if (base === 0) throw new Error("no hay memoria para la pila");
  // La pila crece hacia abajo, desde un múltiplo de 16.
  found.pointer.value = (base + STACK_BYTES) & ~15;
}

export function initRuntime(host: GrammarHost): Promise<void> {
  runtime ??= startRuntime(host).catch((error: unknown) => {
    runtime = undefined;
    throw new RuntimeLoadError(error);
  });
  return runtime;
}
