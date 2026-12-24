import { es } from "../texts/es";
import { Button } from "./button";
import { Header } from "./header";
import { Notice } from "./notice";
import { TextLink } from "./text-link";

/** Página de error general. No enseña el mensaje del error: podría llevar nombres. */
export function ErrorView({ onRetry }: { onRetry: () => void }) {
  return (
    <>
      <Header />
      <main className="mx-auto max-w-2xl space-y-5 px-4 py-10">
        <h1 className="font-medium text-[2rem] leading-10">{es.error.title}</h1>
        <Notice kind="error">{es.error.body}</Notice>
        <div className="flex flex-wrap items-center gap-5">
          <Button variant="primary" onClick={onRetry}>
            {es.error.retry}
          </Button>
          <TextLink href="/" standalone>
            {es.notFound.home}
          </TextLink>
        </div>
      </main>
    </>
  );
}
