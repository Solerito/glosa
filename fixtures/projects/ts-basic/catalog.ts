/**
 * Catálogo de la tienda.
 * @module catalog
 */
import type { Item } from "./cart";

/** Algo que se puede buscar por su nombre. */
export interface Searchable<T = Item> {
  readonly size: number;
  get first(): T | null;
  find(name: string): T | null;
  new (items: T[]): Searchable<T>;
  (name: string): T;
  [key: string]: unknown;
}

export type Filter = {
  /** Precio máximo, en euros. */
  maxPrice?: number;
  matches(item: Item): boolean;
};

export type Sort = "name" | "price";

export enum Status {
  Draft,
  Published = "published",
}

export abstract class Repository<T> {
  static readonly limit: number = 100;
  #cache = new Map<string, T>();

  constructor(
    private readonly items: T[],
    protected label?: string,
  ) {}

  get size(): number {
    return this.items.length;
  }

  /** Recorta la lista a las primeras. */
  set limit(value: number) {
    this.items.length = value;
  }

  abstract key(item: T): string;
}

@sealed
export class Catalog extends Repository<Item> implements Searchable {
  @Log() override key({ name }: Item): string {
    return name;
  }

  find(name: string): Item | null;
  find(name: string, filter: Filter): Item | null;
  find(name: string, filter?: Filter): Item | null {
    return filter ? null : null;
  }

  [Symbol.iterator](): Iterator<Item> {
    return [][Symbol.iterator]();
  }
}

export const createFilter = (maxPrice = 10, ...tags: string[]): Filter => ({
  maxPrice,
  matches: () => tags.length === 0,
});

export const { first, rest: others } = split();
export const Memo = memo(() => null);
let counter = 0;

export namespace Units {
  export const EUR = "€";
  function round(value: number): number {
    return value;
  }
}

declare module "legacy-prices" {
  export function price(id: string): number;
}

declare global {
  interface Window {
    catalog?: Catalog;
  }
}

export default Catalog;
