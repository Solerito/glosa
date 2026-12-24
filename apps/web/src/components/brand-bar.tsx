/**
 * La barra con solo el nombre. Aparte de `Header` porque las páginas de error viajan con la portada:
 * con `Header` se llevaban cada una su copia del panel y del índice (unos 5 kB comprimidos).
 */
import { shellTexts } from "../texts/es-shell";

export const barClass =
  "flex min-h-16 flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2 min-[900px]:gap-x-8 min-[900px]:px-8";
export const brandClass = "flex min-h-11 items-center font-semibold text-[1.375rem]";

export function BrandBar() {
  return (
    <header className={barClass}>
      <span className={brandClass} translate="no">
        {shellTexts.brand}
      </span>
    </header>
  );
}
