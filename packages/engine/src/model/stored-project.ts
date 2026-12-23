import type { StoredProject } from "./output";
import { MODEL_VERSION } from "./project";
import { hasValidReferences } from "./references";
import { storedProjectSchema } from "./schema";

/** El motivo no lleva nada del proyecto: puede acabar en pantalla o en un registro. */
export type StoredProjectResult =
  { ok: true; project: StoredProject } | { ok: false; reason: "version" | "invalid" };

function isOtherVersion(value: unknown): boolean {
  const version = (value as { model?: { modelVersion?: unknown } } | null | undefined)?.model
    ?.modelVersion;
  return typeof version === "number" && !Number.isNaN(version) && version !== MODEL_VERSION;
}

/**
 * Comprueba un proyecto guardado sin fiarse de nada de él. No lanza. Devuelve una copia: lo que
 * se ha comprobado es lo que se usa.
 */
export function readStoredProject(value: unknown): StoredProjectResult {
  try {
    // Antes que el esquema: otra versión tendrá otra forma.
    if (isOtherVersion(value)) return { ok: false, reason: "version" };
    const parsed = storedProjectSchema.safeParse(value);
    if (parsed.success && hasValidReferences(parsed.data)) {
      return { ok: true, project: parsed.data };
    }
  } catch {
    // Un getter o un `Proxy` pueden lanzar: es un dato que no vale.
  }
  return { ok: false, reason: "invalid" };
}
