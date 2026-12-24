/** Quien trae la bicicleta. */
export interface Customer {
  name: string;
  phone: string;
}

/** Una bicicleta que ha pasado alguna vez por el taller. */
export interface Bike {
  id: number;
  /** Número de bastidor, en mayúsculas. */
  serialNumber: string;
  brand: string;
  owner: Customer;
}

export type AppointmentStatus = "booked" | "in-progress" | "done" | "cancelled";

/** Un hueco reservado en el taller para una bicicleta. */
export interface Appointment {
  id: number;
  bikeId: number;
  startsAt: Date;
  minutes: number;
  status: AppointmentStatus;
  /** Piezas que se van a montar, una entrada por unidad. */
  partIds: number[];
}

/** Una pieza del almacén. */
export interface Part {
  id: number;
  sku: string;
  name: string;
  priceCents: number;
  stock: number;
  /** Por debajo de esto hay que pedir más. */
  minStock: number;
}

export interface Invoice {
  id: number;
  appointmentId: number;
  lines: { description: string; amountCents: number }[];
  netCents: number;
  totalCents: number;
  issuedAt: Date;
}
