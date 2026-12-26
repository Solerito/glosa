// Las contraseñas que van sin nombre donde se sabe que lo son (R3 de la 3.6). La lista es cerrada y
// está solo aquí.
import type { Finding } from "./finding";
import { findKeys, type Source, ValueReader } from "./values";

interface Site {
  /** Acaba en el corchete de los argumentos. La contraseña es el segundo. */
  opener: RegExp;
  close: string;
  /** Una tupla o una lista de dos: usuario y contraseña. */
  isPair?: boolean;
}

const SITES: readonly Site[] = [
  // Python: `auth=("usuario", "…")` y `HTTPBasicAuth("usuario", "…")`.
  { opener: /(?<![A-Za-z0-9_$])auth[ \t]{0,4}=[ \t]{0,4}(?=\()/g, close: ")", isPair: true },
  { opener: /(?<![A-Za-z0-9_$])HTTPBasicAuth[ \t]{0,4}(?=\()/g, close: ")" },
  // C#: `new NetworkCredential("usuario", "…")`.
  { opener: /(?<![A-Za-z0-9_$])NetworkCredential[ \t]{0,4}(?=\()/g, close: ")" },
  // TypeScript y JavaScript: `auth: ["usuario", "…"]`.
  {
    opener: /(?<![A-Za-z0-9_$])auth["']?[ \t]{0,4}:[ \t]{0,4}(?=\[)/g,
    close: "]",
    isPair: true,
  },
];

export function positionalPasswords(source: Source, found: Finding[]): void {
  for (const { opener, close, isPair } of SITES) {
    for (const match of source.text.matchAll(opener)) {
      const reader = new ValueReader(source, match.index + match[0].length, null);
      const items = reader.arguments(close);
      if (reader.isBroken || (isPair && items.length !== 2)) continue;
      findKeys(items[1] ?? [], found);
    }
  }
}
