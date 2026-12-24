import assert from "node:assert/strict";
import { test } from "node:test";
import { findNextSlot } from "./schedule";
import type { Appointment } from "./types";

// El 5 de enero de 2026 es lunes.
const monday = (hours: number, minutes = 0) => new Date(2026, 0, 5, hours, minutes);

const booked = (startsAt: Date, minutes: number): Appointment => ({
  id: 1,
  bikeId: 1,
  startsAt,
  minutes,
  status: "booked",
  partIds: [],
});

test("da la hora pedida si el taller está libre", () => {
  assert.deepEqual(findNextSlot(monday(9), 60, []), monday(9));
});

test("salta a la tarde si el trabajo no cabe antes de cerrar", () => {
  assert.deepEqual(findNextSlot(monday(13, 30), 60, []), monday(16));
});

test("espera a que quede un mecánico libre", () => {
  const busy = [booked(monday(9), 60), booked(monday(9), 90)];
  assert.deepEqual(findNextSlot(monday(9), 60, busy), monday(10));
});
