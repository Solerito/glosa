"""Cuánto cuesta una reparación."""

from dataclasses import dataclass

from .catalog import Job

# Los mismos importes que usa la API al facturar.
HOURLY_RATE_CENTS = 3600
VAT_RATE = 0.21


@dataclass
class Estimate:
    """Un presupuesto, con los importes en céntimos."""

    jobs: list[str]
    minutes: int
    net_cents: int
    total_cents: int


class EstimateCalculator:
    """Suma la mano de obra y los materiales de una lista de trabajos."""

    def __init__(self, hourly_rate_cents: int = HOURLY_RATE_CENTS) -> None:
        self.hourly_rate_cents = hourly_rate_cents

    def labor_cents(self, minutes: int) -> int:
        return round(self.hourly_rate_cents * minutes / 60)

    def estimate(self, jobs: list[Job]) -> Estimate:
        """Prepara el presupuesto de varios trabajos.

        Args:
            jobs: Los trabajos, en el orden en que los pide el cliente.

        Returns:
            El presupuesto, con y sin impuestos.
        """
        minutes = sum(job.minutes for job in jobs)
        net_cents = self.labor_cents(minutes) + sum(job.materials_cents for job in jobs)
        return Estimate(
            jobs=[job.name for job in jobs],
            minutes=minutes,
            net_cents=net_cents,
            total_cents=add_vat(net_cents),
        )


def add_vat(net_cents: int) -> int:
    return round(net_cents * (1 + VAT_RATE))
