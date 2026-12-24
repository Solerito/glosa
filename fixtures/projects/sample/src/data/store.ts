import { WorkshopError } from "@/domain/errors";
import type { Appointment, Bike, Invoice, Part } from "@/domain/types";
import { Repository } from "./repository";

/** Las bicicletas, que se buscan por identificador o por bastidor. */
export class BikeRepository extends Repository<Bike> {
  /** Busca por el identificador interno o por el bastidor, que es lo que trae el cliente. */
  lookup(id: number): Bike;
  lookup(serialNumber: string): Bike;
  lookup(key: number | string): Bike {
    if (typeof key === "number") return this.get(key);
    const serialNumber = key.toUpperCase();
    const bike = this.all().find((candidate) => candidate.serialNumber === serialNumber);
    if (!bike) throw new WorkshopError(`No hay ninguna bicicleta con el bastidor ${key}`, 404);
    return bike;
  }
}

/** El almacén de piezas. */
export class PartRepository extends Repository<Part> {
  /** Saca una unidad, si queda. */
  take(id: number): Part {
    const part = this.get(id);
    if (part.stock === 0) throw new WorkshopError(`No quedan unidades de ${part.name}`, 409);
    part.stock -= 1;
    return part;
  }
}

export const bikes = new BikeRepository("la bicicleta");
export const parts = new PartRepository("la pieza");
export const appointments = new Repository<Appointment>("la cita");
export const invoices = new Repository<Invoice>("la factura");

// Lo que suele haber en la estantería.
const STOCK: Omit<Part, "id">[] = [
  { sku: "CAD-11V", name: "Cadena de 11 velocidades", priceCents: 2450, stock: 8, minStock: 4 },
  { sku: "PAS-DIS", name: "Pastillas de freno de disco", priceCents: 1290, stock: 3, minStock: 6 },
  { sku: "CAM-700", name: "Cámara 700x28", priceCents: 650, stock: 20, minStock: 10 },
];
for (const part of STOCK) parts.add(part);
