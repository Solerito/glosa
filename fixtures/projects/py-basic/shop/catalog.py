"""Catálogo de productos."""

from dataclasses import dataclass
from enum import Enum, auto
from typing import Final, NamedTuple, NewType, Protocol, TypeAlias, TypedDict, TypeVar, overload

#: Un comentario no documenta.
MAX_ITEMS: Final = 500
default_currency = "EUR"
"""Moneda si no se dice otra."""

Sku = NewType("Sku", str)
Money: TypeAlias = float
T = TypeVar("T", bound="Product")
type Index[K] = dict[K, "Product"]


class Color(Enum):
    """Colores que se venden."""

    RED = auto()
    GREEN = "green"
    """El de siempre."""
    _ignore_ = ["X"]


class Priced(Protocol):
    def price(self) -> Money: ...


class Row(TypedDict):
    sku: str
    units: int


class Point(NamedTuple):
    x: int
    y: int = 0


@dataclass(frozen=True)
class Product:
    """Un producto del catálogo.

    Attributes:
        sku: Su código.
    """

    sku: Sku
    name: str
    cost: Money = 0.0
    tags: tuple[str, ...] = ()

    @property
    def label(self) -> str:
        """Cómo se enseña."""
        return f"{self.sku} {self.name}"

    @property
    def price(self):
        """float: Precio con impuestos."""
        return self.cost * 1.21

    @price.setter
    def price(self, value):
        object.__setattr__(self, "cost", value / 1.21)


class Catalog:
    """Productos por su código."""

    _instances = 0

    def __init__(self, products=None, *, strict: bool = False) -> None:
        """Crea el catálogo.

        Args:
            products (list[Product], optional): Los primeros.
            strict (bool): Si rechaza repetidos.

        Raises:
            ValueError: Si hay dos iguales.
        """
        self.products: dict[Sku, Product] = {}
        self.strict = strict
        if products:
            for product in products:
                self.add(product)
        self._instances += 1

    def add(self, product: Product) -> None:
        """Añade un producto."""
        if self.strict and product.sku in self.products:
            raise ValueError(f"repetido: {product.sku}")
        self.products[product.sku] = product

    @overload
    def find(self, key: str) -> Product | None: ...
    @overload
    def find(self, key: int) -> list[Product]: ...
    def find(self, key):
        return self.products.get(key)

    @staticmethod
    def empty() -> "Catalog":
        return Catalog()

    @classmethod
    def of(cls, *products: Product, **options) -> "Catalog":
        return cls(list(products), **options)

    def __len__(self) -> int:
        return len(self.products)
