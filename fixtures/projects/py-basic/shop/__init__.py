"""Tienda de ejemplo.

Reúne el catálogo y los avisos de existencias.
"""

from .catalog import Catalog, Color, Product
from .reports import summarize as report
from ._cache import remember
from shop.catalog import Money

__version__ = "1.0.0"
