import { useEffect, useRef } from "react";
import { followViewLink } from "../navigation/fragment";
import { es } from "../texts/es";

export interface IndexItem {
  label: string;
  /** Sin él es un botón: despliega una carpeta o enseña más. */
  href?: string;
  onPress?: () => void;
  expanded?: boolean;
  /** Va detrás, más apagado: cuántos símbolos o por qué falló. */
  detail?: string;
  /** Va debajo, en frase: por qué falló. */
  note?: string;
  /** Enseña más: con la última tanda desaparece y el foco tiene que ir a otro sitio. */
  isMore?: boolean;
  /** Para distinguir dos entradas que se llaman igual. */
  key?: string;
  depth?: number;
  current?: boolean;
}

export interface IndexContent {
  title: string;
  items: IndexItem[];
}

const INDENT = ["", "pl-3", "pl-6", "pl-9", "pl-12"] as const;
const ROW = "flex min-h-11 w-full items-center gap-2 text-left break-all hover:underline";

export function IndexNav({ title, items, onNavigate }: IndexContent & { onNavigate?: () => void }) {
  const list = useRef<HTMLUListElement>(null);
  /** El «Ver más» pulsado y el sitio que ocupaba: ahí sale lo primero nuevo. */
  const landing = useRef<{ at: number; key: string } | null>(null);
  useEffect(() => {
    const pressed = landing.current;
    if (!pressed) return;
    landing.current = null;
    if (items.some(({ key }) => key === pressed.key)) return;
    list.current?.children[pressed.at]?.querySelector<HTMLElement>("a, button")?.focus();
  }, [items]);

  return (
    <nav aria-label={es.header.index}>
      <p className="mb-1 break-all text-faded text-sm" translate="no">
        {title}
      </p>
      <ul ref={list} className="font-mono text-sm" translate="no">
        {items.map((item, at) => {
          const { label, href, onPress, expanded, detail, note, key, depth = 0, current } = item;
          const indent = INDENT[Math.min(depth, INDENT.length - 1)];
          const content = (
            <>
              <span className="min-w-0">
                {label}
                {note !== undefined && (
                  <span className="block break-normal font-serif text-faded" translate="yes">
                    {note}
                  </span>
                )}
              </span>
              {detail !== undefined && (
                <span className="ml-auto flex-none pl-1 text-faded tabular-nums">{detail}</span>
              )}
            </>
          );
          return (
            <li key={key ?? href ?? label}>
              {href === undefined ? (
                <button
                  type="button"
                  aria-expanded={expanded}
                  onClick={() => {
                    if (item.isMore && key) landing.current = { at, key };
                    onPress?.();
                  }}
                  className={`${ROW} ${indent}`}
                >
                  {content}
                </button>
              ) : (
                <a
                  href={href}
                  aria-current={current ? "page" : undefined}
                  onClick={(event) => {
                    followViewLink(event);
                    onNavigate?.();
                  }}
                  className={`${ROW} aria-[current]:font-bold ${indent}`}
                >
                  {content}
                </a>
              )}
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
