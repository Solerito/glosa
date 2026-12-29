"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { routeHref } from "../../navigation/fragment";
import { useProject } from "../../project/use-project";
import { es } from "../../texts/es";
import { privacyTexts } from "../../texts/es-privacy";
import { Button } from "../button";
import { Header } from "../header";
import { Notice } from "../notice";
import { Passage } from "../reference/parts";
import { ConfirmRemove } from "./confirm-remove";
import { formatNumber } from "./format";
import { ScreenTitle } from "./screen-title";
import { useSavedProjects } from "./use-saved-projects";

const texts = privacyTexts;
const link =
  "inline-flex min-h-11 items-center text-verdigris underline underline-offset-4 hover:decoration-2";

/** Solo si sigue abierto en esta pestaña. */
function Back() {
  const { status } = useProject();
  if (status !== "done" && status !== "saved" && status !== "review") return null;
  const view = status === "review" ? "revision" : "referencia";
  return (
    <Link href={`/proyecto${routeHref({ view })}`} className={link}>
      {texts.back}
    </Link>
  );
}

function Erase() {
  const { entries, outcome, clearOutcome, remove } = useSavedProjects();
  const [asking, setAsking] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const count = Array.isArray(entries) ? entries.length : 0;

  return (
    <section aria-labelledby="erase-title" className="space-y-3">
      <h2 ref={title} id="erase-title" tabIndex={-1} className="font-semibold text-lg leading-7">
        {texts.erase.title}
      </h2>
      <p role="status" className="empty:hidden">
        {outcome === "removed" && es.saved.removed}
      </p>
      {outcome === "failed" && <Notice kind="error">{es.saved.removeFailed}</Notice>}
      {entries === null ? (
        <p className="text-faded">{texts.erase.counting}</p>
      ) : entries === "unavailable" ? (
        <Notice kind="warning">{es.saved.unavailable}</Notice>
      ) : (
        <>
          <p id="erase-count">
            {count === 0 ? texts.erase.none : texts.erase.count(count, formatNumber(count))}
          </p>
          {asking ? (
            <ConfirmRemove
              question={es.saved.confirmAll}
              onCancel={() => {
                setAsking(false);
                // El botón vuelve a estar en el siguiente pintado.
                requestAnimationFrame(() => opener.current?.focus());
              }}
              onConfirm={async () => {
                await remove("all");
                setAsking(false);
                title.current?.focus();
              }}
            />
          ) : (
            <Button
              ref={opener}
              disabled={count === 0}
              aria-describedby="erase-count"
              onClick={() => {
                clearOutcome();
                setAsking(true);
              }}
            >
              {texts.erase.button}
            </Button>
          )}
          {count > 0 && <p className="max-w-[36rem] text-faded text-sm">{texts.erase.open}</p>}
        </>
      )}
    </section>
  );
}

export function Privacy() {
  return (
    <>
      <Header homeHref="/" ignoreDrops />
      <main id="contenido" className="@container mx-auto max-w-4xl space-y-10 px-4 pt-6 pb-16">
        <header className="space-y-3">
          <ScreenTitle>{texts.title}</ScreenTitle>
          <p className="max-w-[36rem] text-lg leading-7">{texts.lead}</p>
          <Back />
        </header>
        {[texts.stays, texts.leaves, texts.server, texts.hosting].map(({ title, note, body }) => (
          <Passage key={title} title={title} note={<p>{note}</p>}>
            {body.map((paragraph) => (
              <p key={paragraph}>{paragraph}</p>
            ))}
          </Passage>
        ))}
        <Erase />
      </main>
    </>
  );
}
