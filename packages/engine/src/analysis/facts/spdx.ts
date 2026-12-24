// Los identificadores SPDX que se admiten. Lista cerrada: `GPLv3` o `Apache2` no lo son.

const versions = (name: string, list: string[]) => list.map((version) => `${name}-${version}`);
const gnu = (name: string, list: string[]) =>
  versions(name, list).flatMap((id) => [id, `${id}-only`, `${id}-or-later`]);

const IDS = new Set([
  ...["MIT", "MIT-0", "ISC", "0BSD", "Zlib", "Unlicense", "WTFPL", "PostgreSQL", "NCSA", "X11"],
  ...["Beerware", "MS-PL", "MS-RL", "Ruby", "Vim", "curl", "CC0-1.0", "UPL-1.0", "OFL-1.1"],
  ...["BSL-1.0", "BUSL-1.1", "Elastic-2.0", "SSPL-1.0", "BlueOak-1.0.0", "Python-2.0", "PSF-2.0"],
  ...["BSD-1-Clause", "BSD-2-Clause", "BSD-2-Clause-Patent", "BSD-3-Clause", "BSD-4-Clause"],
  ...["BSD-3-Clause-Clear", "Artistic-1.0", "Artistic-2.0"],
  ...versions("Apache", ["1.0", "1.1", "2.0"]),
  ...versions("MPL", ["1.0", "1.1", "2.0"]),
  ...versions("EPL", ["1.0", "2.0"]),
  ...versions("EUPL", ["1.1", "1.2"]),
  ...versions("CDDL", ["1.0", "1.1"]),
  ...versions("AFL", ["3.0"]),
  ...versions("OSL", ["3.0"]),
  ...versions("CC-BY", ["3.0", "4.0"]),
  ...versions("CC-BY-SA", ["3.0", "4.0"]),
  ...versions("CC-BY-NC", ["3.0", "4.0"]),
  ...versions("CC-BY-ND", ["4.0"]),
  ...versions("CC-BY-NC-SA", ["4.0"]),
  ...gnu("GPL", ["1.0", "2.0", "3.0"]),
  ...gnu("LGPL", ["2.0", "2.1", "3.0"]),
  ...gnu("AGPL", ["1.0", "3.0"]),
]);
const EXCEPTION = /^[A-Za-z0-9][A-Za-z0-9.-]*$/;

/** `MIT`, `(MIT OR Apache-2.0)`, `GPL-2.0+`… Ni `UNLICENSED` ni texto libre. */
export function isSpdxExpression(written: string): boolean {
  if (written.length > 200) return false;
  const words = written.replace(/[()]/g, " ").trim().split(/\s+/);
  if (words.length % 2 === 0) return false;
  return words.every((word, i) => {
    if (i % 2 === 1) return word === "AND" || word === "OR" || word === "WITH";
    // Detrás de `WITH` va una excepción, que no es una licencia.
    if (words[i - 1] === "WITH") return EXCEPTION.test(word);
    return IDS.has(word.endsWith("+") ? word.slice(0, -1) : word);
  });
}

const family = (id: string): string => id.replace(/(?:-only|-or-later|\+)$/, "");

/** Si el texto de `LICENSE` es de alguna de las licencias que nombra el manifiesto. */
export const coversLicense = (expression: string, detected: string): boolean =>
  expression
    .replace(/[()]/g, " ")
    .split(/\s+/)
    .some((id) => family(id) === detected);
