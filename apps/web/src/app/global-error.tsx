"use client";

import { ErrorView } from "../components/error-view";
import { es } from "../texts/es";
import { fontClasses } from "./fonts";
import "./globals.css";

export default function GlobalError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <html lang="es" className={fontClasses}>
      <body>
        <title>{es.error.metaTitle}</title>
        <ErrorView onRetry={retry} />
      </body>
    </html>
  );
}
