import { parts } from "@/data/store";
import { WorkshopError } from "@/domain/errors";
import type { Part } from "@/domain/types";
import { activeAppointments } from "./appointments";

/** Cuántas unidades de cada pieza hay en una lista con una entrada por unidad. */
function countById(partIds: readonly number[]): Map<number, number> {
  const units = new Map<number, number>();
  for (const id of partIds) units.set(id, (units.get(id) ?? 0) + 1);
  return units;
}

/** Saca del almacén lo que se ha montado. Si falta algo, no saca nada. */
export function consumeParts(partIds: readonly number[]): Part[] {
  for (const [id, units] of countById(partIds)) {
    const { name, stock } = parts.get(id);
    if (stock < units) throw new WorkshopError(`No quedan unidades de ${name}`, 409);
  }
  return partIds.map((id) => parts.take(id));
}

export function partsToReorder(): Part[] {
  // Lo apartado para citas pendientes ya no cuenta como disponible.
  const reserved = countById(activeAppointments().flatMap(({ partIds }) => partIds));
  return parts.all().filter((part) => part.stock - (reserved.get(part.id) ?? 0) < part.minStock);
}
