import { Order } from "./order";

export class Customer {
  constructor(
    readonly name: string,
    readonly first: Order,
  ) {}

  discount(total: number): number {
    return total > 100 && this.isRegular() ? total * 0.9 : total;
  }

  isRegular(): boolean {
    return this.first instanceof Order;
  }
}
