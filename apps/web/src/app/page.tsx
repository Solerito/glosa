import { es } from "../texts/es";

export default function HomePage() {
  return (
    <main className="mx-auto max-w-2xl space-y-4 px-5 py-16">
      <h1 className="font-serif text-4xl">{es.home.title}</h1>
      <p className="font-serif text-lg leading-relaxed">{es.home.lead}</p>
      <p className="leading-relaxed text-faded">{es.home.privacy}</p>
      <p className="font-semibold">{es.home.status}</p>
    </main>
  );
}
