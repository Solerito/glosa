"""Informes de existencias."""

import logging
from abc import ABC, abstractmethod
from typing import final, override

__all__ = ["summarize", "Report"]
__all__.append("Product")

from .catalog import Product

logger = logging.getLogger(__name__)
by_name = lambda product: product.name


class Report(ABC):
    """Base de los informes."""

    @property
    @abstractmethod
    def title(self) -> str: ...

    @abstractmethod
    def lines(self):
        """Devuelve las líneas.

        Yields
        ------
        str
            Cada línea.
        """

    async def send(self, to: str, /, retries: int = 3):
        """Envía el informe.

        Parameters
        ----------
        to : str
            Destinatario.
        retries : int, default 3
            Intentos.

        Returns
        -------
        bool
            Si ha llegado.

        Raises
        ------
        ConnectionError
            Si no hay red.
        """
        for _ in range(retries):
            try:
                return await deliver(to, self)
            except OSError:
                logger.warning("reintento")
            except Exception as error:
                raise
        raise ConnectionError


@final
class Summary(Report):
    """@deprecated: usa `summarize`."""

    title = "Resumen"

    @override
    def lines(self):
        yield self.title


def summarize(products, minimum=1, *extra, verbose: bool = False) -> str:
    """Resume los productos.

    :param products: Los que hay.
    :type products: list[Product]
    :param int minimum: El mínimo.
    :returns: El texto.
    :rtype: str
    :raises ValueError: Si no hay ninguno.

    Example:
        >>> summarize([])
        ''
    """
    if not products and verbose or minimum < 0:
        raise ValueError("vacío")

    def line(product):
        if not product:
            raise KeyError(product)
        return product.label

    return "\n".join(line(p) for p in products if p)


try:
    from .fast import deliver
except ImportError:
    async def deliver(to, report):
        return False


if __name__ == "__main__":
    total = len(logger.handlers)

    def main():
        pass
