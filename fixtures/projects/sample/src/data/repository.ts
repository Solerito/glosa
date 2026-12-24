import { WorkshopError } from "@/domain/errors";

/**
 * Un almacén en memoria. Las hijas añaden sus búsquedas; cuando entre la base de datos, solo cambia
 * esta capa.
 */
export class Repository<T extends { id: number }> {
  private readonly items = new Map<number, T>();
  private lastId = 0;
  /** Cómo se llama lo que guarda, para los mensajes de error. */
  private readonly label: string;

  constructor(label: string) {
    this.label = label;
  }

  /** Guarda algo nuevo y le pone identificador. */
  add(data: Omit<T, "id">): T {
    this.lastId += 1;
    const item = { ...data, id: this.lastId } as T;
    this.items.set(item.id, item);
    return item;
  }

  /**
   * Devuelve el elemento con ese identificador.
   *
   * @throws {WorkshopError} si no existe.
   */
  get(id: number): T {
    const item = this.items.get(id);
    if (!item) throw new WorkshopError(`No existe ${this.label} ${id}`, 404);
    return item;
  }

  all(): T[] {
    return [...this.items.values()];
  }
}
