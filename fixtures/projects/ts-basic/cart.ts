export interface Item {
  name: string;
  price: number;
  quantity?: number;
}

export class Cart {
  #items: Item[] = [];

  /** Añade un artículo al carrito. */
  add(item: Item): void {
    this.#items.push(item);
  }

  total(): number {
    return this.#items.reduce((sum, item) => sum + item.price * (item.quantity ?? 1), 0);
  }
}
