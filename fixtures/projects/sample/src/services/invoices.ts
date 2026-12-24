import { invoices } from "@/data/store";
import { type InvoiceLine, LaborLine, PartLine } from "@/domain/invoice-line";
import type { Appointment, Invoice } from "@/domain/types";
import { consumeParts } from "./inventory";

/** IVA general. */
export const VAT_RATE = 0.21;

export function createInvoice(appointment: Appointment): Invoice {
  const lines: InvoiceLine[] = [new LaborLine(appointment.minutes)];
  for (const part of consumeParts(appointment.partIds)) {
    lines.push(new PartLine(part));
  }

  const netCents = lines.reduce((sum, line) => sum + line.total(), 0);
  return invoices.add({
    appointmentId: appointment.id,
    lines: lines.map((line) => ({ description: line.description, amountCents: line.total() })),
    netCents,
    totalCents: Math.round(netCents * (1 + VAT_RATE)),
    issuedAt: new Date(),
  });
}

/** El importe en euros, escrito como en España. */
export function formatEuros(cents: number): string {
  return new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR" }).format(cents / 100);
}
