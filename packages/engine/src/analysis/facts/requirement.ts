// Una dependencia de Python escrita como `nombre[extras] >=1.0 ; marca` (PEP 508).
import { versionValue } from "./text";

const NAME = /^([A-Za-z0-9][A-Za-z0-9._-]*)[ \t]*(?:\[[^\]]*\])?/;
/** Con qué puede empezar lo que sigue al nombre. */
const AFTER_NAME = "<>=!~(@";

export const pypiName = (name: string): string => name.toLowerCase().replace(/[-_.]+/g, "-");

export function parseRequirement(spec: string): { name: string; version: string | null } | null {
  const match = NAME.exec(spec);
  if (!match) return null;
  const rest = spec.slice(match[0].length);
  const marker = rest.indexOf(";");
  let version = (marker < 0 ? rest : rest.slice(0, marker)).trim();
  if (version !== "" && !AFTER_NAME.includes(version.charAt(0))) return null;
  if (version.startsWith("(") && version.endsWith(")")) version = version.slice(1, -1);
  return {
    name: pypiName(match[1] ?? ""),
    version: version.startsWith("@") ? null : versionValue(version),
  };
}
