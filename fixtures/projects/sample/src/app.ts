import express, { type NextFunction, type Request, type Response } from "express";
import { WorkshopError } from "@/domain/errors";
import { appointmentsRouter } from "@/routes/appointments";
import { bikesRouter } from "@/routes/bikes";
import { invoicesRouter } from "@/routes/invoices";
import { partsRouter } from "@/routes/parts";

/** La aplicación, sin arrancar. */
export const app = express();

app.use(express.json());

app.get("/health", (_req, res) => {
  res.json({ status: "ok" });
});

app.use("/api/appointments", appointmentsRouter);
app.use("/api/bikes", bikesRouter);
app.use("/api/parts", partsRouter);
app.use("/api/invoices", invoicesRouter);

// Los errores del taller se explican; del resto no se cuenta nada a quien llama.
function errorHandler(error: unknown, _req: Request, res: Response, _next: NextFunction) {
  if (error instanceof WorkshopError) {
    res.status(error.status).json({ error: error.message });
    return;
  }
  console.error(error);
  res.status(500).json({ error: "Algo ha fallado" });
}

app.use(errorHandler);
