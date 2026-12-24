// Los avisos de un archivo de esquema (R12 y R16 de la 2.6). Los textos que van en `params` se ven en
// pantalla: dicen qué clase de cosa no se entiende, nunca un valor del esquema.
import type { Diagnostic, FilePath, Span } from "../../model/project";

/** De `schema-unsupported`, por archivo. */
const MAX_PER_FILE = 20;
/** De un nombre de tabla, columna, tipo o modelo. Las bases de datos no pasan de 128. */
export const MAX_NAME = 256;
/** De todo el proyecto, con Prisma y SQL (R16). */
export const MAX_ENTITIES = 2_000;
/** Por entidad. */
export const MAX_FIELDS = 500;

export const PROBLEMS = {
  statement: "sentencia sobre tablas que no se entiende",
  unseen: "tabla que no se ha visto crear",
  foreign: "clave ajena a una tabla que no aparece",
  twice: "tabla definida dos veces",
  copy: "tabla copiada de otra consulta o tabla",
  missing: "columna o restricción que no aparece",
  block: "bloque de Prisma roto",
  line: "línea de Prisma que no se entiende",
  relation: "relación que no se puede seguir",
  unclosed: "cadena o comentario sin cerrar",
} as const;

export class Report {
  readonly path: FilePath;
  readonly text: string;
  private readonly found: Diagnostic[];
  private lines: number[] | null = null;
  private count = 0;
  private readonly limits = new Set<string>();

  constructor(path: FilePath, text: string, found: Diagnostic[]) {
    this.path = path;
    this.text = text;
    this.found = found;
  }

  span(start: number, end: number): Span {
    const from = this.position(start);
    const to = this.position(end);
    return {
      startLine: from.line,
      startColumn: from.column,
      endLine: to.line,
      endColumn: to.column,
      startOffset: start,
      endOffset: end,
    };
  }

  add(problem: keyof typeof PROBLEMS, start: number, end: number, table?: string): void {
    if (this.count >= MAX_PER_FILE) return;
    this.count += 1;
    const params: Diagnostic["params"] = { path: this.path, problem: PROBLEMS[problem] };
    if (table !== undefined) params.table = table;
    this.found.push({
      severity: "warning",
      code: "schema-unsupported",
      params,
      at: { path: this.path, span: this.span(start, end) },
    });
  }

  /** Una vez por archivo y tope. */
  limit(diagnostic: { limit: string }): void {
    if (this.limits.has(diagnostic.limit)) return;
    this.limits.add(diagnostic.limit);
    this.found.push({
      severity: "warning",
      code: "limit-reached",
      params: { ...diagnostic },
      at: { path: this.path, span: null },
    });
  }

  private position(offset: number): { line: number; column: number } {
    if (this.lines === null) {
      this.lines = [0];
      for (let at = this.text.indexOf("\n"); at >= 0; at = this.text.indexOf("\n", at + 1)) {
        this.lines.push(at + 1);
      }
    }
    let low = 0;
    let high = this.lines.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if ((this.lines[middle] as number) <= offset) low = middle;
      else high = middle - 1;
    }
    return { line: low + 1, column: offset - (this.lines[low] as number) };
  }
}
