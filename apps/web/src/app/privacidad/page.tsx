import type { Metadata } from "next";
import { Privacy } from "../../components/screens/privacy";
import { privacyTexts } from "../../texts/es-privacy";

export const metadata: Metadata = {
  title: privacyTexts.metaTitle,
};

export default function PrivacyPage() {
  return <Privacy />;
}
