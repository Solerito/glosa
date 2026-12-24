import { WorkshopError } from "./errors";
import type { Part } from "./types";

/** Cualquier cosa que se pueda cobrar en una factura. */
export interface Billable {
  readonly description: string;
  /** Importe en céntimos, sin impuestos. */
  total(): number;
}

/** Una línea de factura. Cada hija dice cuánto vale una unidad; el resto es común. */
export abstract class InvoiceLine implements Billable {
  readonly description: string;
  readonly quantity: number;

  constructor(description: string, quantity: number) {
    if (quantity <= 0) {
      throw new WorkshopError(`Cantidad no válida en «${description}»`);
    }
    this.description = description;
    this.quantity = quantity;
  }

  /** Precio de una unidad, en céntimos. */
  abstract unitPrice(): number;

  /** Cantidad por precio, redondeada al céntimo. */
  total(): number {
    return Math.round(this.unitPrice() * this.quantity);
  }
}

/** La mano de obra, que se cobra por horas. */
export class LaborLine extends InvoiceLine {
  static readonly HOURLY_RATE_CENTS = 3600;

  constructor(minutes: number) {
    super("Mano de obra", minutes / 60);
  }

  unitPrice(): number {
    return LaborLine.HOURLY_RATE_CENTS;
  }
}

/** Una pieza montada en la bicicleta. */
export class PartLine extends InvoiceLine {
  private readonly part: Part;

  constructor(part: Part, quantity = 1) {
    super(part.name, quantity);
    this.part = part;
  }

  unitPrice(): number {
    return this.part.priceCents;
  }
}
