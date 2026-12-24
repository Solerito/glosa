/** Algo que el taller no permite. Lleva el código HTTP con el que se responde. */
export class WorkshopError extends Error {
  readonly status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.name = "WorkshopError";
    this.status = status;
  }
}
