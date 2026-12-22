import type { Metadata } from "next";
import { es } from "../texts/es";

export const metadata: Metadata = {
  title: es.notFound.metaTitle,
};

export default function NotFound() {
  return (
    <main className="mx-auto max-w-2xl space-y-4 px-5 py-16">
      <h1 className="font-serif text-3xl">{es.notFound.title}</h1>
      <p className="leading-relaxed">{es.notFound.body}</p>
      <p>
        {/* Sin `next/link`: desde el 404, Next carga el documento entero igualmente. */}
        <a href="/" className="text-verdigris underline underline-offset-4">
          {es.notFound.home}
        </a>
      </p>
    </main>
  );
}
