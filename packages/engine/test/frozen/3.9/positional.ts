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
  /** De la 3.8. */
  added?: boolean;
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
  // Python: `HTTPDigestAuth("usuario", "…")` (R9 de la 3.8).
  { opener: /(?<![A-Za-z0-9_$])HTTPDigestAuth[ \t]{0,4}(?=\()/g, close: ")", added: true },
  // C#: `NetworkCredential c = new("usuario", "…")`, con el tipo delante (R9 de la 3.8).
  {
    opener:
      /(?<![A-Za-z0-9_$])NetworkCredential\??[ \t]{1,8}[A-Za-z_]\w{0,60}[ \t]{0,8}=[ \t\r\n]{0,40}new[ \t]{0,4}(?=\()/g,
    close: ")",
    added: true,
  },
];

export function positionalPasswords(source: Source, found: Finding[]): void {
  for (const { opener, close, isPair, added } of SITES) {
    for (const match of source.text.matchAll(opener)) {
      const reader = new ValueReader(source, match.index + match[0].length, null);
      const items = reader.arguments(close);
      if (reader.isBroken || (isPair && items.length !== 2)) continue;
      const keys: Finding[] = [];
      // Aquí va una contraseña: también las de R1 de la 3.8.
      findKeys(items[1] ?? [], keys, undefined, undefined, true);
      for (const key of keys) found.push(added ? { ...key, added } : key);
    }
  }
}
