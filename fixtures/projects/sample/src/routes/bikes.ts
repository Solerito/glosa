import { type Request, type Response, Router } from "express";
import { bikes } from "@/data/store";
import { WorkshopError } from "@/domain/errors";

export const bikesRouter = Router();

bikesRouter.get("/", listBikes);
bikesRouter.get("/:serialNumber", findBike);
bikesRouter.post("/", registerBike);

function listBikes(_req: Request, res: Response) {
  res.json(bikes.all());
}

function findBike(req: Request, res: Response) {
  res.json(bikes.lookup(String(req.params.serialNumber)));
}

/** Da de alta una bicicleta con los datos de quien la trae. */
function registerBike(req: Request, res: Response) {
  const { serialNumber, brand, owner } = req.body ?? {};
  if (!serialNumber || !brand || !owner?.name || !owner?.phone) {
    throw new WorkshopError("Faltan el bastidor, la marca o los datos del cliente");
  }
  const bike = bikes.add({
    serialNumber: String(serialNumber).toUpperCase(),
    brand: String(brand),
    owner: { name: String(owner.name), phone: String(owner.phone) },
  });
  res.status(201).json(bike);
}
