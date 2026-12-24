import type { Metadata } from "next";
import { Project } from "../../components/screens/project";
import { es } from "../../texts/es";

// El título no lleva nunca el nombre del proyecto.
export const metadata: Metadata = {
  title: es.project.metaTitle,
  robots: { index: false },
};

export default function ProjectPage() {
  return <Project />;
}
