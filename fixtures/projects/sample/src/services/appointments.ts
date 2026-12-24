import { appointments, bikes, parts } from "@/data/store";
import { WorkshopError } from "@/domain/errors";
import { findNextSlot } from "@/domain/schedule";
import type { Appointment, Invoice } from "@/domain/types";
import { createInvoice } from "./invoices";

export interface BookingRequest {
  bikeId: number;
  from: Date;
  minutes: number;
  partIds?: number[];
}

/** Reserva el primer hueco libre a partir de la fecha pedida. */
export function bookAppointment({ bikeId, from, minutes, partIds = [] }: BookingRequest) {
  const bike = bikes.lookup(bikeId);
  // Mejor saber ahora que una pieza no existe que al ir a facturar.
  for (const id of partIds) parts.get(id);
  const startsAt = findNextSlot(from, minutes, appointments.all());
  if (!startsAt) throw new WorkshopError("No hay ningún hueco en los próximos 30 días", 409);
  return appointments.add({
    bikeId: bike.id,
    startsAt,
    minutes,
    partIds,
    status: "booked",
  });
}

export function activeAppointments(): Appointment[] {
  return appointments
    .all()
    .filter(({ status }) => status === "booked" || status === "in-progress")
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
}

/** Da por terminada una cita y emite su factura. */
export function completeAppointment(id: number): Invoice {
  const appointment = appointments.get(id);
  if (appointment.status === "done" || appointment.status === "cancelled") {
    throw new WorkshopError("Esa cita ya está cerrada", 409);
  }
  const invoice = createInvoice(appointment);
  appointment.status = "done";
  return invoice;
}

export function cancelAppointment(id: number): void {
  const appointment = appointments.get(id);
  if (appointment.status !== "booked") {
    throw new WorkshopError("Solo se puede anular una cita que no ha empezado", 409);
  }
  appointment.status = "cancelled";
}
