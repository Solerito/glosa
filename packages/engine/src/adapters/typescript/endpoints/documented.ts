// El tipo que un comentario de JavaScript le da a un parámetro (R10 de la 1.3), cuando es de un
// paquete: con él, `@param {import("fastify").FastifyInstance} app` es un enrutador (R1 de la 1.5).
import type { Comment } from "../comments";
import type { Context } from "../context";
import { firstIndex } from "../source";
import type { WrittenType } from "./collect";

/** Entre el comentario y los parámetros solo cabe la cabecera de la función. */
const MAX_HEADER = 300;
const COMMENTS = /\/\/[^\n]*|\/\*[^*]*\*+(?:[^/*][^*]*\*+)*\//g;
/**
 * `export const a = fp(async function b`, y nada más: una llamada ya cerrada, un `=>` o un nombre
 * suelto en la línea de antes dicen que el comentario es de otra cosa. Cada repetición exige su
 * signo, así que no retrocede.
 */
const HEADER =
  /^\s*(?:export\s+)?(?:default\s+)?(?:(?:const|let|var)\s+)?(?:[\w$.]+\s*[=:]\s*)*(?:[\w$.]+\s*\(\s*)*(?:static\s+)?(?:async\b\s*)?(?:function\b\s*(?:\*\s*)?)?(?:[\w$]+\s*)?$/;

/** `import("paquete").Nombre`, sin nada detrás que lo cambie. */
const IMPORTED = String.raw`import\(\s*["']([^"'\\\n]{1,200})["']\s*\)\.([A-Za-z_$][\w$]{0,100})(?![\w$.[])`;
const AS_TYPE = new RegExp(`^!?${IMPORTED}`);
const TYPEDEF = new RegExp(`^\\{\\s*!?${IMPORTED}[^{}]{0,200}\\}\\s*([A-Za-z_$][\\w$]{0,100})`);
const PLAIN_NAME = /^[A-Za-z_$][\w$]{0,100}$/;

export class DocumentedTypes {
  private readonly context: Context;
  private docs: Comment[] | undefined;
  private aliases: Map<string, WrittenType> | undefined;
  /** Los de cada comentario, leído una sola vez. */
  private readonly read = new Map<Comment, Map<string, WrittenType>>();

  constructor(context: Context) {
    this.context = context;
  }

  /** Los de la función cuyos parámetros empiezan en `start`, por nombre. */
  before(start: number): ReadonlyMap<string, WrittenType> | null {
    this.docs ??= this.context.comments.filter((comment) => comment.doc);
    const comment = this.docs[firstIndex(this.docs, ({ end }) => end > start) - 1];
    if (!comment || start - comment.end > MAX_HEADER) return null;
    const header = this.context.source.slice(comment.end, start).replace(COMMENTS, " ");
    if (!HEADER.test(header) || !this.context.belongs(comment, start)) return null;
    let found = this.read.get(comment);
    if (!found) {
      found = new Map();
      for (const [name, written] of this.context.read(comment).paramTypes) {
        const type = this.typeOf(written);
        if (type) found.set(name, type);
      }
      this.read.set(comment, found);
    }
    return found;
  }

  private typeOf(written: string): WrittenType | null {
    const direct = AS_TYPE.exec(written);
    if (direct) return { specifier: direct[1] as string, name: direct[2] as string };
    return PLAIN_NAME.test(written) ? (this.typedefs().get(written) ?? null) : null;
  }

  /** `@typedef {import("x").Y} Nombre`, de cualquier comentario del archivo. */
  private typedefs(): Map<string, WrittenType> {
    if (this.aliases) return this.aliases;
    this.aliases = new Map();
    for (const comment of this.docs ?? []) {
      const text = this.context.source.slice(comment.start, comment.end);
      if (!text.includes("@typedef")) continue;
      for (const tag of this.context.read(comment).doc.tags) {
        const found = tag.name === "typedef" ? TYPEDEF.exec(tag.text) : null;
        if (!found) continue;
        const [, specifier, name, alias] = found as unknown as string[];
        this.aliases.set(alias as string, {
          specifier: specifier as string,
          name: name as string,
        });
      }
    }
    return this.aliases;
  }
}
