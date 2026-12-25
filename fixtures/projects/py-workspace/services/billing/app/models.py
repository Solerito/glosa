import types
from dataclasses import dataclass

from shared.types import Amount

__all__ = ["Invoice"]


class Model:
    def save(self) -> None:
        pass


@dataclass
class Invoice(Model):
    total: Amount = 0.0

    def save(self) -> None:
        super().save()


class Draft(types.SimpleNamespace):
    pass


def _round(value):
    return round(value, 2)
