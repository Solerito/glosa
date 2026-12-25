"""La API de presupuestos."""

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

from .catalog import JOBS, Job, find_job
from .pricing import Estimate, EstimateCalculator

app = FastAPI(title="Presupuestos del taller")
calculator = EstimateCalculator()


class EstimateRequest(BaseModel):
    """Lo que pide el cliente: los códigos de los trabajos."""

    jobs: list[str] = Field(min_length=1)


@app.get("/jobs")
def list_jobs() -> list[Job]:
    return list(JOBS)


@app.post("/estimates")
def create_estimate(request: EstimateRequest) -> Estimate:
    """Presupuesta los trabajos pedidos por su código."""
    jobs: list[Job] = []
    for code in request.jobs:
        job = find_job(code)
        if job is None:
            raise HTTPException(status_code=404, detail=f"No hacemos el trabajo «{code}»")
        jobs.append(job)
    return calculator.estimate(jobs)
