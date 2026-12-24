import { es } from "../texts/es";

export interface IndexItem {
  label: string;
  href: string;
  depth?: 0 | 1 | 2;
  current?: boolean;
}

export interface IndexContent {
  title: string;
  items: IndexItem[];
}

const INDENT = ["", "pl-[1.125rem]", "pl-9"] as const;

export function IndexNav({ title, items, onNavigate }: IndexContent & { onNavigate?: () => void }) {
  return (
    <nav aria-label={es.header.index}>
      <p className="mb-1 break-all text-faded text-sm" translate="no">
        {title}
      </p>
      <ul className="font-mono text-sm" translate="no">
        {items.map(({ label, href, depth = 0, current }) => (
          <li key={href}>
            <a
              href={href}
              aria-current={current ? "page" : undefined}
              onClick={onNavigate}
              className={`flex min-h-11 items-center break-all hover:underline aria-[current]:font-bold ${INDENT[depth]}`}
            >
              {label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
