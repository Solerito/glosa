import { Entity } from "@shop/core";
import { Customer } from "./customer";

export class Order extends Entity {
  customer: Customer | null = null;
  prices: number[] = [];

  total(): number {
    const sum = this.prices.reduce((all, price) => all + price, 0);
    return this.customer?.discount(sum) ?? sum;
  }

  assign(name: string): void {
    this.customer = new Customer(name, this);
  }

  protected override kind() {
    return "order";
  }
}
