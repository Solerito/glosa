// El deflate crudo con el `DecompressionStream` de la plataforma, cortando en cuanto se pasa.

// `lib: es2024` y `types: []` no lo traen; existe en Node y en los navegadores admitidos.
declare const DecompressionStream: new (
  format: "deflate-raw",
) => {
  readable: {
    getReader(): {
      read(): Promise<{ done: false; value: Uint8Array } | { done: true }>;
      cancel(): Promise<void>;
    };
  };
  writable: {
    getWriter(): {
      ready: Promise<unknown>;
      write(chunk: Uint8Array): Promise<void>;
      close(): Promise<void>;
      abort(): Promise<void>;
    };
  };
};

// Un trozo comprimido puede salir multiplicado por mil de golpe: se escriben trozos pequeños.
const CHUNK = 512;
const ignore = () => undefined;

export interface Inflated {
  /** Los bytes comprimidos que se le han dado. */
  fed: number;
  produced: number;
  /** `null` si los datos están dañados o truncados, les sobran bytes o pasan del tope. */
  bytes: Uint8Array | null;
}

export async function inflateRaw(data: Uint8Array, limit: number): Promise<Inflated> {
  const stream = new DecompressionStream("deflate-raw");
  const writer = stream.writable.getWriter();
  const reader = stream.readable.getReader();
  const parts: Uint8Array[] = [];
  let fed = 0;
  let produced = 0;
  let isStopped = false;

  // Se escribe aparte: la escritura no avanza hasta que se lee la salida.
  const writeAll = async () => {
    for (let at = 0; at < data.length; at += CHUNK) {
      await writer.ready;
      if (isStopped) return;
      const chunk = data.subarray(at, at + CHUNK);
      fed += chunk.length;
      await writer.write(chunk);
    }
    await writer.close();
  };
  // Los fallos de los datos los cuenta también la lectura, que es la que se atiende.
  writeAll().catch(ignore);

  let isDone = false;
  try {
    // El tamaño de cada trozo de salida depende del navegador: se mira en todos.
    while (!isDone && produced <= limit) {
      const result = await reader.read();
      if (result.done) isDone = true;
      else {
        produced += result.value.length;
        if (produced <= limit) parts.push(result.value);
      }
    }
  } catch {
    // Datos dañados, truncados o con bytes de sobra.
  }
  isStopped = true;
  if (!isDone) {
    reader.cancel().catch(ignore);
    writer.abort().catch(ignore);
    return { fed, produced, bytes: null };
  }

  const bytes = new Uint8Array(produced);
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.length;
  }
  return { fed, produced, bytes };
}
