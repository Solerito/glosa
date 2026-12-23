"""Inventario mínimo de un almacén."""

from dataclasses import dataclass


@dataclass
class Product:
    sku: str
    stock: int = 0


class Inventory:
    def __init__(self) -> None:
        self._products: dict[str, Product] = {}

    def add(self, product: Product) -> None:
        """Registra un producto."""
        self._products[product.sku] = product

    def missing(self, minimum: int = 1) -> list[str]:
        return [sku for sku, p in self._products.items() if p.stock < minimum]


async def restock(inventory: Inventory, skus: list[str]) -> None:
    for sku in skus:
        inventory.add(Product(sku, stock=10))
