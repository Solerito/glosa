// Copia de `origin/main` antes de la 3.6. No se actualiza: es el juez de `secrets-floor.test.ts`.

/** Un trozo del texto que hay que tapar. */
export interface Finding {
  start: number;
  end: number;
  /** Los de un mismo secreto partido en varios trozos se cuentan una vez. `null`: es él solo. */
  group: number | null;
}

/** Lo que se escribe en su lugar. Sin palabras: el motor no lleva textos en español. */
export const MASK = "***";

/** Lo que se pone donde iría la clave, en un ejemplo o en una plantilla. */
const PLACEHOLDER = [
  /^[*•xX._?-]+$/,
  // Lo que se rellena luego: `%s`, `%(clave)s` y `:clave`.
  /^%[a-z]$|^%\(\w+\)[a-z]$|^:\w+$/,
  /^<.*>$|^\[.*\]$|^\{.*\}$|^%.*%$|\$\{|\{\{/,
  /^\$(?:[{(]|[A-Za-z_]\w*$|\d+$)/,
  /^(?:change[-_]?me|dummy|example|placeholder|redacted|todo|none|null|undefined|true|false)$/i,
  /^(?:your[-_]|my[-_]?(?:password|secret|token|key))/i,
  /[-_]here$/i,
];

export const isPlaceholder = (value: string): boolean =>
  PLACEHOLDER.some((pattern) => pattern.test(value));
