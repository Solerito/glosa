import { shellTexts } from "../texts/es-shell";
import { BrandBar } from "./brand-bar";
import { Button } from "./button";
import { Notice } from "./notice";
import { TextLink } from "./text-link";

/** Página de error general. No enseña el mensaje del error: podría llevar nombres. */
export function ErrorView({ onRetry }: { onRetry: () => void }) {
  return (
    <>
      <BrandBar />
      <main className="mx-auto max-w-2xl space-y-5 px-4 py-10">
        <h1 className="font-medium text-[2rem] leading-10">{shellTexts.error.title}</h1>
        <Notice kind="error">{shellTexts.error.body}</Notice>
        <div className="flex flex-wrap items-center gap-5">
          <Button variant="primary" onClick={onRetry}>
            {shellTexts.error.retry}
          </Button>
          <TextLink href="/" standalone>
            {shellTexts.notFound.home}
          </TextLink>
        </div>
      </main>
    </>
  );
}
