import type { Metadata } from "next";
import { es } from "../../texts/es";
import { Lab } from "./lab";

// Provisional: se borra en la tarea 1.8. Nadie la enlaza.
export const metadata: Metadata = {
  title: es.lab.metaTitle,
  robots: { index: false, follow: false },
};

export default function LabPage() {
  return <Lab />;
}
