// `requirements*.txt`. Las opciones, como `-r` u `--index-url`, no se siguen ni se enseñan.
import { addDependency, languageClaim, PYPI } from "./known";
import type { Claims, ManifestReader, ManifestSource } from "./reader";
import { parseRequirement } from "./requirement";
import { linesOf, spansOf } from "./text";

const INSTALLED = "requirements.txt";

/** Un `#` al principio o detrás de un espacio. */
function withoutComment(line: string): string {
  for (let at = line.indexOf("#"); at >= 0; at = line.indexOf("#", at + 1)) {
    const before = line.charAt(at - 1);
    if (at === 0 || before === " " || before === "\t") return line.slice(0, at);
  }
  return line;
}

/** La dependencia de una línea, sin las opciones de detrás ni la barra que la continúa. */
function specOf(line: string): string {
  const text = withoutComment(line);
  const options = text.search(/[ \t]--/);
  const spec = (options < 0 ? text : text.slice(0, options)).trim();
  return spec.endsWith("\\") ? spec.slice(0, -1).trim() : spec;
}

function read({ path, text }: ManifestSource): Claims {
  const spans = spansOf(text);
  const claims: Claims = {};
  let hasRequirements = false;
  for (const line of linesOf(text)) {
    const spec = specOf(line.text);
    if (spec === "" || spec.startsWith("-")) continue;
    const parsed = parseRequirement(spec);
    if (!parsed) continue;
    if (!hasRequirements) claims.stack = [languageClaim("Python")];
    hasRequirements = true;
    const known = PYPI.get(parsed.name);
    if (!known) continue;
    const start = line.offset + line.text.indexOf(spec);
    addDependency(claims, known, parsed.version, spans(start, start + spec.length));
  }
  if (path.slice(path.lastIndexOf("/") + 1).toLowerCase() === INSTALLED) {
    claims.install = [{ value: `pip install -r ${INSTALLED}`, span: null }];
  }
  return claims;
}

export const requirements: ManifestReader = {
  names: ["requirements*.txt"],
  matches: (name) => name.startsWith("requirements") && name.endsWith(".txt"),
  describesProject: true,
  gives: ["stack", "install", "tests"],
  read,
};
