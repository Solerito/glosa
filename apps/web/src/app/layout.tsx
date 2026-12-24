import type { Metadata } from "next";
import { connection } from "next/server";
import type { ReactNode } from "react";
import { es } from "../texts/es";
import { fontClasses } from "./fonts";
import "./globals.css";

export const metadata: Metadata = {
  title: es.meta.title,
  description: es.meta.description,
};

export default async function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  // Todo se renderiza por petición, también el 404: una página prerenderizada no
  // lleva nonce y la CSP bloquearía sus scripts.
  await connection();

  return (
    <html lang="es" className={fontClasses}>
      <body>{children}</body>
    </html>
  );
}
