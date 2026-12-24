import { type Request, type Response, Router } from "express";
import { WorkshopError } from "@/domain/errors";
import {
  activeAppointments,
  bookAppointment,
  cancelAppointment,
  completeAppointment,
} from "@/services/appointments";
import { formatEuros } from "@/services/invoices";

export const appointmentsRouter = Router();

appointmentsRouter.get("/", listAppointments);
appointmentsRouter.post("/", createAppointment);
appointmentsRouter.post("/:id/complete", finishAppointment);
appointmentsRouter.delete("/:id", removeAppointment);

function listAppointments(_req: Request, res: Response) {
  res.json(activeAppointments());
}

/** Pide cita. El cuerpo lleva `bikeId`, `minutes` y, si se quiere, `from` y `partIds`. */
function createAppointment(req: Request, res: Response) {
  const { bikeId, minutes, from, partIds } = req.body ?? {};
  if (!bikeId) throw new WorkshopError("Falta la bicicleta");
  const date = from ? new Date(from) : new Date();
  if (Number.isNaN(date.getTime())) throw new WorkshopError("La fecha no es válida");
  const appointment = bookAppointment({
    bikeId: Number(bikeId),
    minutes: Number(minutes),
    from: date,
    partIds: Array.isArray(partIds) ? partIds.map(Number) : [],
  });
  res.status(201).json(appointment);
}

function finishAppointment(req: Request, res: Response) {
  const invoice = completeAppointment(Number(req.params.id));
  res.json({ ...invoice, total: formatEuros(invoice.totalCents) });
}

function removeAppointment(req: Request, res: Response) {
  cancelAppointment(Number(req.params.id));
  res.status(204).end();
}
