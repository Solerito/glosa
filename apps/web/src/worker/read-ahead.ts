/**
 * Pide antes las lecturas siguientes de una carpeta, mientras se analiza la actual: en frío, cada
 * archivo espera al disco. Lo entregado no se retiene. Cancelar termina el worker y con él todo.
 */
import type { ProjectInput } from "@glosa/engine";

type BinarySource = Extract<ProjectInput, { kind: "zip" }>["data"];

export const AHEAD_FILES = 8;
export const AHEAD_BYTES = 8 * 1024 * 1024;

export function createReadAhead() {
  const held = new Map<BinarySource, Promise<ArrayBuffer>>();
  const positions = new Map<BinarySource, number>();
  let queue: BinarySource[] = [];
  /** La primera de `queue` que aún no se ha pedido. */
  let next = 0;
  let bytes = 0;

  function fill(from: number) {
    for (next = Math.max(next, from); held.size < AHEAD_FILES; next += 1) {
      const source = queue[next];
      if (!source || bytes + source.size > AHEAD_BYTES) return;
      const read = source.arrayBuffer();
      // El fallo lo recibe quien lo pida; si nadie lo pide, no es un error suelto.
      read.catch(() => {});
      held.set(source, read);
      bytes += source.size;
    }
  }

  function take(source: BinarySource): Promise<ArrayBuffer> {
    const read = held.get(source);
    if (read) {
      held.delete(source);
      bytes -= source.size;
    }
    const at = positions.get(source);
    // Primero la que se espera y después las que vienen.
    const result = read ?? source.arrayBuffer();
    if (at !== undefined) fill(at + 1);
    return result;
  }

  const originals = new WeakMap<BinarySource, BinarySource>();

  return {
    wrap(source: BinarySource): BinarySource {
      const wrapped = { size: source.size, arrayBuffer: () => take(source) };
      originals.set(wrapped, source);
      return wrapped;
    },
    /** Lo que se va a leer, en orden. Sin argumentos, se olvida todo. */
    plan(coming: BinarySource[] = []) {
      held.clear();
      positions.clear();
      bytes = 0;
      next = 0;
      queue = coming.flatMap((source) => originals.get(source) ?? []);
      for (const [index, source] of queue.entries()) positions.set(source, index);
    },
  };
}
