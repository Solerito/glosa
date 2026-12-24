import type { Metadata } from "next";
import { Header } from "../components/header";
import { TextLink } from "../components/text-link";
import { es } from "../texts/es";

export const metadata: Metadata = {
  title: es.notFound.metaTitle,
};

export default function NotFound() {
  return (
    <>
      <Header />
      <main className="mx-auto max-w-2xl space-y-4 px-4 py-10">
        <h1 className="font-medium text-[2rem] leading-10">{es.notFound.title}</h1>
        <p>{es.notFound.body}</p>
        <p>
          {/* Sin `next/link`: desde el 404, Next carga el documento entero igualmente. */}
          <TextLink href="/" standalone>
            {es.notFound.home}
          </TextLink>
        </p>
      </main>
    </>
  );
}
