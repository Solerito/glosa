import { type Request, type Response, Router } from "express";
import { invoices } from "@/data/store";

export const invoicesRouter = Router();

invoicesRouter.get("/:id", showInvoice);

function showInvoice(req: Request, res: Response) {
  res.json(invoices.get(Number(req.params.id)));
}
