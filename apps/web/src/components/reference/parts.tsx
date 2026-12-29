"use client";

import type { ReferenceLink } from "@glosa/engine";
import type { ReactNode } from "react";
import { entryKey, followViewLink, routeHref, type Target } from "../../navigation/fragment";
import type { ReferenceData } from "../../project/reference";
import { uniqueSymbol } from "../../project/reference";
import { referenceTexts } from "../../texts/es-reference";
import { Button } from "../button";
import type { Resolve } from "../comment";
import { formatNumber } from "../screens/format";
import { useReveal } from "../screens/use-reveal";

export const linkClass =
  "text-verdigris underline underline-offset-4 [overflow-wrap:anywhere] hover:decoration-2";
/** Para los enlaces que van solos: 44 px de alto. */
export const rowLink = `inline-flex min-h-11 items-center ${linkClass}`;

export function Go({
  to,
  className = rowLink,
  onFollow,
  children,
}: {
  to: Target;
  className?: string;
  /** Lo que se hace con un clic normal, en lugar de navegar. */
  onFollow?: () => void;
  children: ReactNode;
}) {
  return (
    <a
      href={routeHref(to)}
      onClick={onFollow ? (event) => followViewLink(event, onFollow) : followViewLink}
      className={className}
    >
      {children}
    </a>
  );
}

export const resolver =
  (data: ReferenceData): Resolve =>
  (name, label) => {
    const found = uniqueSymbol(data, name);
    const id = found?.symbol.declarations[0]?.id;
    return id === undefined ? null : (
      <Go to={{ symbol: id }} className={linkClass}>
        {label}
      </Go>
    );
  };

/** Enlace a otro símbolo, módulo o a algo de fuera. */
export function LinkTo({ link, marked }: { link: ReferenceLink; marked?: boolean }) {
  // Donde las seguras y las posibles van juntas, cada posible lo dice.
  const mark = marked && link.confidence !== "exact" && (
    <span className="text-faded text-sm">({referenceTexts.possibleLink})</span>
  );
  if (link.kind === "external") {
    return (
      <span className="inline-flex min-h-11 flex-wrap items-center gap-x-3">
        <span className="font-mono text-sm [overflow-wrap:anywhere]" translate="no">
          {link.name}
        </span>
        <span className="text-faded text-sm">
          {link.packageName ? (
            <>
              {referenceTexts.externalPackage}{" "}
              <span className="[overflow-wrap:anywhere]" translate="no">
                {link.packageName}
              </span>
            </>
          ) : (
            referenceTexts.external
          )}
        </span>
        {mark}
      </span>
    );
  }
  return (
    <span className="flex flex-wrap items-center gap-x-3">
      <Go to={link.kind === "symbol" ? { symbol: link.id } : { module: link.path }}>
        <span className="font-mono text-sm" translate="no">
          {link.kind === "symbol" ? link.name : link.path}
        </span>
      </Go>
      {link.kind === "symbol" && (
        <span className="text-faded text-sm [overflow-wrap:anywhere]" translate="no">
          {link.path}
        </span>
      )}
      {mark}
    </span>
  );
}

const PAGE = 100;
/** Lo desplegado en cada entrada del historial: al volver, la página mide lo mismo. */
const shownByEntry = new Map<string, number>();

export function MoreList<Item>({
  id,
  items,
  keyOf,
  render,
  className,
}: {
  id: string;
  items: readonly Item[];
  keyOf: (item: Item, index: number) => string;
  render: (item: Item) => ReactNode;
  className?: string;
}) {
  const key = `${entryKey()}:${id}`;
  const { list, shown, left, more } = useReveal<HTMLUListElement>(items.length, PAGE, {
    initial: shownByEntry.get(key),
    onShow: (count) => shownByEntry.set(key, count),
  });
  return (
    <>
      <ul ref={list} className={className}>
        {items.slice(0, shown).map((item, index) => (
          <li key={keyOf(item, index)} className="min-w-0">
            {render(item)}
          </li>
        ))}
      </ul>
      {left > 0 && <Button onClick={more}>{referenceTexts.more(formatNumber(left))}</Button>}
    </>
  );
}

export function Links({
  id,
  links,
  marked,
}: {
  id: string;
  links: readonly ReferenceLink[];
  marked?: boolean;
}) {
  return (
    <MoreList
      id={id}
      items={links}
      keyOf={(_, index) => String(index)}
      render={(link) => <LinkTo link={link} marked={marked} />}
    />
  );
}

/**
 * Un tramo de la página: lo que se lee, en la columna; lo que se apunta sobre ello, al margen. El
 * margen es el mismo que el de las notas del código.
 */
export function Passage({
  title,
  note,
  children,
}: {
  title?: string;
  note?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="passage">
      <div className="min-w-0 space-y-2">
        {title && <h2 className="font-semibold text-lg leading-7">{title}</h2>}
        {children}
      </div>
      {note && <div className="min-w-0 space-y-2 text-faded text-sm">{note}</div>}
    </section>
  );
}

export function GitHubLink({ url, which }: { url: string | null; which?: string }) {
  if (!url) return null;
  return (
    <p>
      <a href={url} target="_blank" rel="noreferrer noopener" className={rowLink}>
        {referenceTexts.github}
        {/* Con varios, cada enlace dice de qué líneas es. */}
        {which}
      </a>
      <span className="block text-faded text-sm">{referenceTexts.githubNote}</span>
    </p>
  );
}

export function Breadcrumb({ items }: { items: { label: string; to: Target }[] }) {
  return (
    <nav aria-label={referenceTexts.breadcrumb}>
      <ol className="flex flex-wrap items-center gap-x-2 text-sm">
        {items.map(({ label, to }, index) => (
          <li key={routeHref(to)} className="flex min-w-0 items-center gap-2">
            {index > 0 && (
              <span aria-hidden="true" className="text-faded">
                /
              </span>
            )}
            <Go to={to}>
              <span translate="no">{label}</span>
            </Go>
          </li>
        ))}
      </ol>
    </nav>
  );
}
