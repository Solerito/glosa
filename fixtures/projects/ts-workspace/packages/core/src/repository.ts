import type { Entity } from "./entity.js";

export interface Reader<T extends Entity> {
  load(id: string): T;
}

export class NotFoundError extends Error {
  constructor(id: string) {
    super(`No existe ${id}`);
  }
}

export class MemoryRepository<T extends Entity> implements Reader<T> {
  readonly #items = new Map<string, T>();

  load(id: string): T {
    const found = this.#items.get(id);
    if (!found) throw new NotFoundError(id);
    return found;
  }

  store(item: T): void {
    this.validate(item);
    this.#items.set(item.id, item);
  }

  protected validate(item: T): void {
    if (!item.id || item.id.length > 40) throw new RangeError("Identificador no válido");
  }
}
