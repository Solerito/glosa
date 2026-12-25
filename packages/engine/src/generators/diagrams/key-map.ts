// Un `Map` para textos que vienen del proyecto. Por encima de 16.383 caracteres, V8 usa la longitud
// como hash: miles de rutas larguísimas e igual de largas chocan todas y buscar se vuelve cuadrático.
// Aquí una clave larga se busca a trozos que sí se distinguen.

const CHUNK = 16_383;

export class KeyMap<V> {
  private readonly ends = new Map<string, V>();
  private readonly next = new Map<string, KeyMap<V>>();

  /** La última clave larga buscada: la carpeta de un módulo se suele buscar otra vez enseguida. */
  private lastKey: string | null = null;
  private lastValue: V | undefined;

  get(key: string): V | undefined {
    // Buscar en uno vacío también cuesta el hash.
    if (this.ends.size === 0 && this.next.size === 0) return undefined;
    if (key.length <= CHUNK) return this.ends.get(key);
    // Comparar dos textos es mucho más barato que calcular el hash de uno.
    if (key === this.lastKey) return this.lastValue;
    let node: KeyMap<V> | undefined = this;
    let at = 0;
    for (; node && key.length - at > CHUNK; at += CHUNK) {
      node = node.next.get(key.slice(at, at + CHUNK));
    }
    this.lastKey = key;
    this.lastValue = node?.ends.get(key.slice(at));
    return this.lastValue;
  }

  set(key: string, value: V): void {
    this.lastKey = null;
    let node: KeyMap<V> = this;
    let at = 0;
    for (; key.length - at > CHUNK; at += CHUNK) {
      const chunk = key.slice(at, at + CHUNK);
      let child = node.next.get(chunk);
      if (!child) {
        child = new KeyMap();
        node.next.set(chunk, child);
      }
      node = child;
    }
    node.ends.set(key.slice(at), value);
  }
}
