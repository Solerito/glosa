// Los topes de `PLAN.md` 4.5 y de la especificación 1.2 (R18 y R19).
const MB = 1_048_576;

export const MAX_ZIP_BYTES = 50 * MB;
/** Entradas de un zip, o archivos de una carpeta. */
export const MAX_ENTRIES = 20_000;
export const MAX_FILE_BYTES = MB;
/** Lo descomprimido (o leído) en total, con bytes reales. */
export const MAX_TOTAL_BYTES = 300 * MB;
/** Lo comprimido que se lee en total: solo se alcanza con entradas solapadas. */
export const MAX_TOTAL_PACKED_BYTES = 50 * MB;
export const MAX_INCLUDED_FILES = 5_000;
export const MAX_PATH_LENGTH = 1024;
/** Lo que se enseña de una ruta rechazada. */
export const MAX_REPORTED_PATH = 200;
/** Trabajo de comparar `.gitignore`: reglas probadas y estados del comparador. */
export const MAX_IGNORE_STEPS = 50_000_000;
/** Reglas de todos los `.gitignore`: cada una ocupa memoria. */
export const MAX_IGNORE_RULES = 50_000;
/** Lo que cuesta leer todos los `.gitignore`: bytes comprimidos, descomprimidos y un fijo. */
export const MAX_IGNORE_BYTES = 4 * MB;
