import { type Reader, Repository } from "@shop/core";
import type { Order } from "./order";

export class OrderRepository extends Repository<Order> implements Reader<Order> {
  override store(order: Order): void {
    super.store(order);
    this.log(order);
  }

  protected override validate(order: Order): void {
    if (order.total() < 0) throw new RangeError("Total negativo");
    super.validate(order);
  }

  private log(order: Order): void {
    console.log(order.id, this.load(order.id));
  }
}
