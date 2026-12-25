"use client";

import { ErrorView } from "../components/error-view";
import { shellTexts } from "../texts/es-shell";
import { fontClasses } from "./fonts";
import "./globals.css";

export default function GlobalError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <html lang="es" className={fontClasses}>
      <body>
        <title>{shellTexts.error.metaTitle}</title>
        <ErrorView onRetry={retry} />
      </body>
    </html>
  );
}
