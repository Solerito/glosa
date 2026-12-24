import { type Request, type Response, Router } from "express";
import { parts } from "@/data/store";
import { partsToReorder } from "@/services/inventory";

export const partsRouter = Router();

partsRouter.get("/", listParts);
partsRouter.get("/reorder", listReorder);

function listParts(_req: Request, res: Response) {
  res.json(parts.all());
}

/** El pedido de la semana: lo que se va a quedar por debajo del mínimo. */
function listReorder(_req: Request, res: Response) {
  res.json(partsToReorder());
}
