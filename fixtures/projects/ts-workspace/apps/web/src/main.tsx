import { Button } from "@shop/ui";
import { Spinner } from "@shop/ui/icons/Spinner";
import { Order } from "@/orders/order";
import { OrderRepository } from "@/orders/order-repository";
import * as format from "@/format";
import "./styles.css";

const orders = new OrderRepository();

export function App() {
  const order = Order.create();
  orders.store(order);
  return (
    <main title={format.money(order.total())}>
      <Button busy={false}>Pagar</Button>
      <Spinner />
    </main>
  );
}

export const loadSettings = () => import("./settings");
