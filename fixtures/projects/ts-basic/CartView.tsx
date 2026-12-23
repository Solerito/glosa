import type { Item } from "./cart";

interface CartViewProps {
  items: readonly Item[];
  onRemove: (name: string) => void;
}

export function CartView({ items, onRemove }: CartViewProps) {
  if (items.length === 0) return <p>El carrito está vacío.</p>;
  return (
    <ul className="cart">
      {items.map((item) => (
        <li key={item.name}>
          {item.name}: {item.price.toFixed(2)} €
          <button type="button" onClick={() => onRemove(item.name)}>
            Quitar
          </button>
        </li>
      ))}
    </ul>
  );
}
