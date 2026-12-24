import { EmptyState } from "../components/empty-state";
import { es } from "../texts/es";

export default function HomePage() {
  return (
    <main className="mx-auto max-w-2xl space-y-5 px-4 py-16">
      <h1 className="font-medium text-[2.5rem] leading-[3rem]">{es.home.title}</h1>
      <p className="text-lg leading-7">{es.home.lead}</p>
      <p>{es.home.privacy}</p>
      <EmptyState>{es.home.status}</EmptyState>
    </main>
  );
}
