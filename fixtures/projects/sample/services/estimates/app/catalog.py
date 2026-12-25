"""Los trabajos que se presupuestan."""

from dataclasses import dataclass


@dataclass(frozen=True)
class Job:
    """Un trabajo de taller, con su tiempo y sus materiales."""

    code: str
    name: str
    minutes: int
    materials_cents: int = 0


JOBS = (
    Job("brakes", "Ajuste de frenos", 30),
    Job("chain", "Cambio de cadena", 20, 2450),
    Job("tube", "Cambio de cámara", 15, 650),
    Job("overhaul", "Revisión completa", 120),
)


def find_job(code: str) -> Job | None:
    """El trabajo con ese código, o `None` si no se hace."""
    return next((job for job in JOBS if job.code == code), None)
