import type { Metadata } from "next";
import { Privacy } from "../../components/screens/privacy";
import { es } from "../../texts/es";

export const metadata: Metadata = {
  title: es.privacy.metaTitle,
};

export default function PrivacyPage() {
  return <Privacy />;
}
