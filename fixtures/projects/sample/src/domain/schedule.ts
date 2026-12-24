import { WorkshopError } from "./errors";
import type { Appointment } from "./types";

/** Horario del taller: por día de la semana (0 es domingo), los tramos en horas. */
export const OPENING_HOURS: Record<number, [opens: number, closes: number][]> = {
  1: [[9, 14], [16, 20]],
  2: [[9, 14], [16, 20]],
  3: [[9, 14], [16, 20]],
  4: [[9, 14], [16, 20]],
  5: [[9, 14], [16, 20]],
  6: [[10, 14]],
};

const SLOT_MINUTES = 30;
const LONGEST_JOB_MINUTES = 240;
const DAYS_AHEAD = 30;

/** ¿Se pisan dos trabajos? Acabar justo cuando empieza otro no cuenta. */
export function overlaps(start: Date, minutes: number, other: Appointment): boolean {
  const end = start.getTime() + minutes * 60_000;
  const otherStart = other.startsAt.getTime();
  const otherEnd = otherStart + other.minutes * 60_000;
  return start.getTime() < otherEnd && otherStart < end;
}

export function findNextSlot(
  from: Date,
  minutes: number,
  booked: readonly Appointment[],
  mechanics = 2,
): Date | null {
  if (!Number.isInteger(minutes) || minutes <= 0) {
    throw new WorkshopError("La duración tiene que ser un número de minutos");
  }
  if (minutes > LONGEST_JOB_MINUTES) {
    throw new WorkshopError("Un trabajo tan largo hay que partirlo en varias citas");
  }

  const pending = booked.filter(
    ({ status }) => status === "booked" || status === "in-progress",
  );

  for (let day = 0; day < DAYS_AHEAD; day += 1) {
    const date = new Date(from);
    date.setDate(date.getDate() + day);
    // Los domingos no tienen tramos.
    for (const [opens, closes] of OPENING_HOURS[date.getDay()] ?? []) {
      for (let at = opens * 60; at + minutes <= closes * 60; at += SLOT_MINUTES) {
        const start = new Date(date);
        start.setHours(0, at, 0, 0);
        if (start < from) continue;
        // El trabajo cabe si queda algún mecánico libre.
        const busy = pending.filter((other) => overlaps(start, minutes, other)).length;
        if (busy < mechanics) return start;
      }
    }
  }
  return null;
}
