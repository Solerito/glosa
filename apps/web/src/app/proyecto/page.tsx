import type { Metadata } from "next";
import { Project } from "../../components/screens/project";
import { projectTexts } from "../../texts/es-project";

// El título no lleva nunca el nombre del proyecto.
export const metadata: Metadata = {
  title: projectTexts.metaTitle,
  robots: { index: false },
};

export default function ProjectPage() {
  return <Project />;
}
