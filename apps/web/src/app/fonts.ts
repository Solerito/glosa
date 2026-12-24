import localFont from "next/font/local";

const literata = localFont({
  src: "../fonts/Literata-latin.woff2",
  weight: "400 700",
  display: "swap",
  variable: "--font-literata",
  fallback: ["Georgia", "serif"],
  adjustFontFallback: "Times New Roman",
});

// Sin precarga: hay páginas sin código. Las líneas tienen altura fija, así que nada salta.
const commitMono = localFont({
  src: "../fonts/CommitMono-latin.woff2",
  weight: "400 700",
  display: "swap",
  variable: "--font-commit",
  fallback: ["ui-monospace", "Consolas", "monospace"],
  adjustFontFallback: false,
  preload: false,
});

export const fontClasses = `${literata.variable} ${commitMono.variable}`;
