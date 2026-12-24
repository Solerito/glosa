// Para mirar a mano cuánto sale una revisión de hora y media.
import { LaborLine } from "../src/domain/invoice-line";
import { formatEuros } from "../src/services/invoices";

console.log(formatEuros(new LaborLine(90).total()));
