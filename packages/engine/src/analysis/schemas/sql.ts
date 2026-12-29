// Aplica en orden las sentencias de un esquema SQL (R5, R6, R8, R12 y R13 de la 2.6). De una
// sentencia solo se lee lo que cambia las tablas; los valores se saltan sin guardarlos.
import type { DataEntity, Diagnostic } from "../../model/project";
import { type PROBLEMS, Report } from "./report";
import { Cursor, commaItems, isNameToken, isSign, refOf } from "./sql-cursor";
import { ALTER_MODIFIERS, type Statement, statements, type Token, tokensOf } from "./sql-lexer";
import { type Column, type Constraint, type Ref, SqlSchema, type Table } from "./sql-tables";

/** Lo de `ALTER TABLE` que no cambia columnas ni claves. */
const SILENT_ACTIONS = new Set([
  ...["OWNER", "ENGINE", "AUTO_INCREMENT", "COMMENT", "DEFAULT", "CHARACTER", "CHARSET", "COLLATE"],
  ...["CONVERT", "ORDER", "ALGORITHM", "LOCK", "ROW_FORMAT", "ENABLE", "DISABLE", "FORCE", "NO"],
  ...["REPLICA", "CLUSTER", "VALIDATE", "CHECK", "NOCHECK", "RESET", "INHERIT", "KEY_BLOCK_SIZE"],
  ...["PACK_KEYS", "DISCARD", "IMPORT", "ATTACH", "DETACH", "WITH"],
]);
/** De ellas, las que también pueden ser una columna, con lo que las sigue cuando son opción. */
const SWITCHABLE = [
  ...["KEYS", "TRIGGER", "ROW", "RULE", "CONSTRAINT", "ALWAYS", "REPLICA"],
  "CHANGE_TRACKING",
];
const FOLLOWERS = new Map<string, readonly string[]>([
  ["OWNER", ["TO"]],
  ["ENGINE", ["INNODB", "MYISAM", "MEMORY", "ARCHIVE", "CSV", "BLACKHOLE", "ARIA", "NDB"]],
  ["CHARSET", ["UTF8", "UTF8MB3", "UTF8MB4", "LATIN1", "ASCII", "UCS2", "UTF16", "DEFAULT"]],
  ["CHARACTER", ["SET"]],
  ["ALGORITHM", ["DEFAULT", "INSTANT", "INPLACE", "COPY"]],
  ["LOCK", ["DEFAULT", "NONE", "SHARED", "EXCLUSIVE"]],
  ["ROW_FORMAT", ["DEFAULT", "DYNAMIC", "FIXED", "COMPRESSED", "REDUNDANT", "COMPACT"]],
  ["AUTO_INCREMENT", []],
  ["RESET", []],
  ["KEY_BLOCK_SIZE", []],
  ["PACK_KEYS", ["DEFAULT"]],
  ["COMMENT", []],
  ["ENABLE", SWITCHABLE],
  ["DISABLE", SWITCHABLE],
  ["FORCE", ["ROW"]],
  ["NO", ["INHERIT", "FORCE"]],
  ["REPLICA", ["IDENTITY"]],
  ["CLUSTER", ["ON"]],
  ["VALIDATE", ["CONSTRAINT"]],
  ["NOCHECK", ["CONSTRAINT"]],
  ["DISCARD", ["TABLESPACE", "PARTITION"]],
  ["IMPORT", ["TABLESPACE", "PARTITION"]],
  ["ATTACH", ["PARTITION"]],
  ["DETACH", ["PARTITION"]],
]);
/** Lo que va entre los paréntesis de `geometry(…)`. */
const SHAPES = new Set([
  ...["GEOMETRY", "POINT", "LINESTRING", "POLYGON", "MULTIPOINT", "MULTILINESTRING"],
  ...["MULTIPOLYGON", "GEOMETRYCOLLECTION"],
]);
/** Lo que sigue a `ENGINE =` en MySQL. */
const ENGINES = new Set(FOLLOWERS.get("ENGINE"));
/** Las que van entre la clase de un índice y su paréntesis, sin ser su nombre. */
const INDEX_WORDS = ["KEY", "INDEX", "CLUSTERED", "NONCLUSTERED", "COLUMNSTORE"];
/** Lo que sigue al nombre de una columna y no al de un índice: `key check (…)`. */
const COLUMN_RULES = [
  ...["CHECK", "DEFAULT", "REFERENCES", "AS", "GENERATED", "CONSTRAINT", "COLLATE"],
  ...["NOT", "NULL", "PRIMARY"],
];
/** Con una de estas, un `INDEX` de SQL Server: detrás del tipo de una columna no van. */
const CLUSTERING = ["CLUSTERED", "NONCLUSTERED", "COLUMNSTORE"];
/** Las que SQLite crea para sí. */
const OWN_TABLE = /^sqlite_/i;
/** En una sentencia `DO` o en un `EXEC`, el SQL va dentro de una cadena y no se lee. */
const TOUCHES_TABLES = /(?:create|alter|drop|rename)\s{1,40}table/i;

type Verb = "add" | "drop-column" | "drop-constraint" | null;

export function readSql(
  files: Iterable<readonly [string, string]>,
  maxTables: number,
  found: Diagnostic[],
): DataEntity[] {
  const schema = new SqlSchema(maxTables);
  for (const [path, text] of files) {
    const report = new Report(path, text, found);
    const unclosed = (offset: number) => report.add("unclosed", offset, offset + 1);
    schema.forgetTemporaries();
    // De qué motor es cada archivo se decide por él solo: ante la duda, no se borra.
    schema.mysql = false;
    for (const statement of statements(text, { unclosed })) {
      new Reader(schema, report).apply(statement);
    }
  }
  return schema.entities();
}

class Reader {
  private readonly schema: SqlSchema;
  private readonly report: Report;
  /** Dentro de un `DO`: solo `CREATE TABLE` y `ALTER TABLE`, y protegidos por un `IF`. */
  private readonly block: boolean;
  /** La sentencia o la acción que se está leyendo: ahí apuntan los avisos. */
  private start = 0;
  private end = 0;

  constructor(schema: SqlSchema, report: Report, block = false) {
    this.schema = schema;
    this.report = report;
    this.block = block;
  }

  apply({ tokens, tooLong }: Statement): void {
    this.locate(tokens);
    this.schema.mysql ||= isMysql(tokens, this.report.text);
    if (tooLong) {
      this.problem("statement");
      return;
    }
    const cursor = new Cursor(tokens);
    const head = cursor.next()?.upper;
    if (head === "CREATE") this.create(cursor);
    else if (head === "ALTER") this.alter(cursor);
    else if (this.block) {
      // Lo que no se aplica de un bloque y cambiaría las tablas.
      const changes = head === "DROP" || head === "RENAME" || hidesSql(tokens);
      if (changes) this.problem("statement");
    } else if (head === "DROP") this.drop(cursor);
    else if (head === "RENAME") this.renameTables(cursor);
    else if (head === "EXEC" || head === "EXECUTE") this.execute(cursor);
    else if (head === "DO") this.doBlock(tokens);
  }

  /** `DO $$ … $$`. Entre comillas simples no se lee: solo se dice. */
  private doBlock(tokens: readonly Token[]): void {
    const { text } = this.report;
    const body = tokens.find(({ kind, start }) => kind === "string" && text[start] === "$");
    if (!body) {
      if (hidesSql(tokens)) this.problem("statement");
      return;
    }
    const base = text.indexOf("$", body.start + 1) + 1;
    const unclosed = (offset: number) => this.report.add("unclosed", offset, offset + 1);
    // Un solo nivel: dentro, otro `DO` no se abre.
    for (const inner of statements(body.text, { base, block: true, unclosed })) {
      new Reader(this.schema, this.report, true).apply(inner);
    }
  }

  private locate(tokens: readonly Token[]): void {
    this.start = tokens[0]?.start ?? 0;
    this.end = tokens.at(-1)?.end ?? this.start;
  }

  private problem(problem: keyof typeof PROBLEMS, table?: string): void {
    // En un bloque, que ya esté o que falte es lo que mira su `IF`.
    if (this.block && (problem === "missing" || problem === "twice")) return;
    this.report.add(problem, this.start, this.end, table);
  }

  private create(cursor: Cursor): void {
    if (cursor.take("UNIQUE")) {
      if (!cursor.take("CLUSTERED")) cursor.take("NONCLUSTERED");
      if (!cursor.take("INDEX")) return;
      if (this.block) {
        this.problem("statement");
        return;
      }
      this.createIndex(cursor);
      return;
    }
    // Los índices que no son únicos no cambian nada.
    if (cursor.is("INDEX")) return;
    let temporary = false;
    let replaces = false;
    let virtual = false;
    while (!cursor.done && !["TABLE", "VIEW", "SEQUENCE"].some((word) => cursor.is(word))) {
      const word = cursor.next()?.upper;
      temporary ||= word === "TEMP" || word === "TEMPORARY";
      replaces ||= word === "REPLACE";
      virtual ||= word === "VIRTUAL";
    }
    if (cursor.take("VIEW") || cursor.take("SEQUENCE")) {
      this.notATable(cursor);
      return;
    }
    if (!cursor.take("TABLE")) return;
    const ifNot = cursor.take("IF", "NOT", "EXISTS");
    const ref = cursor.tableName();
    if (!ref) {
      this.problem("statement");
      return;
    }
    if (temporary || ref.name.startsWith("#")) {
      this.schema.shadow(ref);
      return;
    }
    if (OWN_TABLE.test(ref.name.slice(ref.name.lastIndexOf(".") + 1))) {
      this.schema.ignore(ref);
      return;
    }
    const existing = this.schema.taken(ref);
    if (existing) {
      if (replaces) this.schema.drop(existing);
      else {
        if (!ifNot) this.problem("twice", ref.name);
        return;
      }
    }
    if (virtual) {
      this.schema.ignore(ref);
      this.problem("statement", ref.name);
      return;
    }
    const body = cursor.group();
    if (!body || body[0]?.upper === "SELECT") {
      this.schema.ignore(ref);
      const copies =
        body !== null ||
        ["AS", "LIKE", "OF", "PARTITION", "SELECT"].some((word) => cursor.is(word));
      this.problem(copies ? "copy" : "statement", ref.name);
      return;
    }
    const table = this.schema.create(ref, this.report, this.start, this.end);
    if (!table) return;
    // Columnas que salen de otra tabla o de una consulta: faltan.
    if (cursor.rest().some(({ upper }) => upper === "SELECT" || upper === "INHERITS")) {
      table.truncated = true;
      this.problem("copy", table.name);
    }
    this.tableItems(table, body);
  }

  /** Un `ALTER TABLE` de una vista o una secuencia no es de una tabla que falte. */
  private notATable(cursor: Cursor): void {
    cursor.take("IF", "NOT", "EXISTS");
    const ref = cursor.tableName();
    if (ref && !this.schema.find(ref)) this.schema.ignore(ref);
  }

  /** `CREATE UNIQUE INDEX` de columnas sueltas y sin `WHERE`: es un `UNIQUE`. */
  private createIndex(cursor: Cursor): void {
    cursor.take("CONCURRENTLY");
    cursor.take("IF", "NOT", "EXISTS");
    const unnamed = cursor.is("ON") || cursor.is("USING");
    const name = unnamed ? null : (cursor.parts()?.parts.at(-1) ?? null);
    while (!cursor.done && !cursor.is("ON")) cursor.next();
    if (!cursor.take("ON")) return;
    cursor.take("ONLY");
    const ref = cursor.tableName();
    // Puede ser de una vista materializada.
    const table = ref && this.schema.find(ref);
    if (!table) return;
    if (cursor.take("USING")) cursor.next();
    const group = cursor.group();
    if (!group) {
      this.problem("statement", table.name);
      return;
    }
    const columns = this.indexColumns(table, group);
    if (!columns) return;
    while (!cursor.done) {
      if (cursor.take("INCLUDE") || cursor.take("WITH")) cursor.group();
      else if (cursor.take("NULLS")) {
        cursor.take("NOT");
        cursor.next();
      } else if (cursor.take("TABLESPACE") || cursor.take("USING") || cursor.take("ON")) {
        cursor.next();
      } else break;
    }
    // Parcial: solo es única para algunas filas.
    if (!cursor.is("WHERE")) this.schema.addIndex(table, columns, name);
  }

  /** `null` si alguna es una expresión o no está. */
  private indexColumns(table: Table, group: readonly Token[]): Column[] | null {
    const columns: Column[] = [];
    for (const item of commaItems(group)) {
      const cursor = new Cursor(item);
      const name = cursor.identifier();
      if (name === null) return null;
      // `name(10)` es el principio de una columna; `lower(email)`, una expresión.
      if (cursor.sign("(")) {
        if (!/^\d/.test(cursor.peek(1)?.text ?? "")) return null;
        cursor.group();
      }
      // Detrás solo van palabras: `DESC`, `COLLATE "C"`, la clase de operadores.
      if (cursor.rest().some((token) => token.kind === "punct" && token.text !== ".")) return null;
      const column = this.schema.column(table, name);
      if (!column) {
        if (!table.truncated) this.problem("missing", table.name);
        return null;
      }
      columns.push(column);
    }
    return columns.length > 0 ? [...new Set(columns)] : null;
  }

  /** Cada aviso apunta a lo suyo, no al principio de la sentencia. */
  private tableItems(table: Table, body: readonly Token[]): void {
    for (const item of commaItems(body)) {
      this.locate(item);
      this.tableItem(table, new Cursor(item));
    }
  }

  /** Una columna o una restricción de tabla. */
  private tableItem(table: Table, cursor: Cursor): void {
    const name = this.constraintName(cursor);
    if (name !== null || isTableConstraint(cursor)) this.tableConstraint(table, cursor, name);
    else if (cursor.is("LIKE")) {
      table.truncated = true;
      this.problem("copy", table.name);
    } else this.column(table, cursor);
  }

  private constraintName(cursor: Cursor): string | null {
    if (!cursor.take("CONSTRAINT")) return null;
    // El nombre es opcional: `CONSTRAINT PRIMARY KEY (…)`.
    const isKind = ["PRIMARY", "FOREIGN", "UNIQUE", "CHECK"].some((word) => cursor.is(word));
    return isKind ? null : cursor.identifier();
  }

  private tableConstraint(table: Table, cursor: Cursor, name: string | null): void {
    if (cursor.take("PRIMARY", "KEY")) {
      while (!cursor.done && !cursor.sign("(")) cursor.next();
      const columns = this.columnList(table, cursor);
      if (columns) this.schema.constrain(table, { kind: "primary", columns, dead: false }, name);
    } else if (cursor.take("UNIQUE")) {
      let own: string | null = null;
      while (!cursor.done && !cursor.sign("(")) {
        if (cursor.take("NULLS", "DISTINCT") || cursor.take("NULLS", "NOT", "DISTINCT")) continue;
        if (cursor.take("USING")) {
          cursor.next();
          continue;
        }
        const token = cursor.next() as Token;
        if (!INDEX_WORDS.includes(token.upper)) own ??= token.text;
      }
      const columns = this.columnList(table, cursor);
      if (columns) {
        this.schema.constrain(table, { kind: "unique", columns, dead: false }, name ?? own);
      }
    } else if (cursor.take("FOREIGN", "KEY")) {
      while (!cursor.done && !cursor.sign("(")) cursor.next();
      const columns = this.columnList(table, cursor);
      if (!columns) return;
      if (!cursor.take("REFERENCES")) {
        this.problem("statement", table.name);
        return;
      }
      this.references(table, cursor, columns, name);
    } else if (isInlineIndex(cursor) && cursor.is("UNIQUE", 2)) {
      this.uniqueIndex(table, cursor);
    } else if (cursor.is("CHECK") || cursor.is("EXCLUDE") || cursor.is("DEFAULT")) {
      const used = name ?? `${table.name}_check`;
      this.schema.constrain(table, { kind: "other", dead: false }, used);
    }
    // Lo demás son índices.
  }

  /** `INDEX ix UNIQUE … (…)`: sus columnas no se repiten, salvo que lleve `WHERE`. */
  private uniqueIndex(table: Table, cursor: Cursor): void {
    cursor.take("INDEX");
    const name = cursor.identifier();
    while (!cursor.done && !cursor.sign("(")) cursor.next();
    const columns = this.columnList(table, cursor);
    if (columns && !cursor.rest().some(({ upper }) => upper === "WHERE")) {
      this.schema.constrain(table, { kind: "unique", columns, dead: false }, name);
    }
  }

  /** `null` si no se entiende o nombra columnas que no están; ya queda dicho. */
  private columnList(table: Table, cursor: Cursor): Column[] | null {
    const group = cursor.group();
    const columns: Column[] = [];
    for (const item of commaItems(group ?? [])) {
      const list = new Cursor(item);
      const name = list.identifier();
      // `lower(email)` es una expresión; `name(10)`, el principio de una columna.
      if (name === null || (list.sign("(") && !/^\d/.test(list.peek(1)?.text ?? ""))) {
        this.problem("statement", table.name);
        return null;
      }
      const column = this.schema.column(table, name);
      if (!column) {
        if (!table.truncated) this.problem("missing", table.name);
        return null;
      }
      columns.push(column);
    }
    // Cada una cuenta una vez: así una clave no pasa de las 500 columnas de su tabla.
    if (columns.length > 0) return [...new Set(columns)];
    this.problem("statement", table.name);
    return null;
  }

  private references(table: Table, cursor: Cursor, columns: Column[], name: string | null): void {
    const ref = cursor.tableName();
    if (!ref) {
      this.problem("statement", table.name);
      return;
    }
    const target = this.schema.find(ref) ?? null;
    const to = commaItems(cursor.group() ?? []).map((item) => {
      const written = new Cursor(item).identifier() ?? "";
      const column = (target && this.schema.column(target, written)) ?? null;
      return { column, name: written };
    });
    const { report, start, end } = this;
    const constraint: Constraint = {
      ...{ kind: "foreign", columns, target, ref, to },
      ...{ report, start, end, born: 0, dead: false },
    };
    this.schema.constrain(table, constraint, name);
  }

  private column(table: Table, cursor: Cursor): void {
    const name = cursor.identifier();
    if (name === null) {
      this.problem("statement", table.name);
      return;
    }
    if (this.schema.column(table, name)) {
      if (!this.block) this.problem("statement", table.name);
      return;
    }
    const { name: type, suffix } = cursor.type();
    const column = this.schema.addColumn(table, name, type, suffix, this.report);
    if (column) this.columnRules(table, column, cursor);
  }

  /** `NOT NULL`, claves y `REFERENCES` escritos en la columna. */
  private columnRules(table: Table, column: Column, cursor: Cursor): void {
    let name: string | null = null;
    const columns = [column];
    while (!cursor.done) {
      if (cursor.take("CONSTRAINT")) {
        name = cursor.identifier();
        continue;
      }
      if (cursor.take("PRIMARY")) {
        this.schema.constrain(table, { kind: "primary", columns, dead: false }, name);
      } else if (cursor.take("UNIQUE")) {
        this.schema.constrain(table, { kind: "unique", columns, dead: false }, name);
      } else if (cursor.take("NOT", "NULL")) column.nullable = false;
      else if (cursor.take("NULL")) column.nullable = true;
      else if (cursor.take("REFERENCES")) this.references(table, cursor, columns, name);
      else if (cursor.take("CHECK")) {
        cursor.group();
        const used = name ?? `${table.name}_${column.name}_check`;
        this.schema.constrain(table, { kind: "other", dead: false }, used);
      } else if (cursor.take("DEFAULT")) {
        cursor.expression();
        if (name !== null) this.schema.constrain(table, { kind: "other", dead: false }, name);
      } else if (cursor.take("ON")) {
        // `ON DELETE SET NULL` no dice nada de la columna.
        const word = cursor.next()?.upper;
        if (word === "DELETE" || word === "UPDATE" || word === "CONFLICT") {
          const action = cursor.next()?.upper;
          if (action === "SET" || action === "NO") cursor.next();
        }
      } else if (cursor.sign("(")) cursor.group();
      else cursor.next();
      name = null;
    }
  }

  private alter(cursor: Cursor): void {
    if (cursor.take("INDEX")) {
      this.alterIndex(cursor);
      return;
    }
    if (cursor.take("TYPE")) {
      this.alterType(cursor);
      return;
    }
    while (ALTER_MODIFIERS.has(cursor.peek()?.upper ?? "")) cursor.next();
    if (!cursor.take("TABLE")) return;
    const ifExists = cursor.take("IF", "EXISTS");
    cursor.take("ONLY");
    const ref = cursor.tableName();
    if (!ref) {
      this.problem("statement");
      return;
    }
    if (cursor.sign("*")) cursor.next();
    const table = this.schema.find(ref);
    if (!table) {
      if (!ifExists && !this.schema.isIgnored(ref)) this.problem("unseen", ref.name);
      return;
    }
    if (!cursor.take("WITH", "CHECK")) cursor.take("WITH", "NOCHECK");
    let verb: Verb = null;
    for (const item of commaItems(cursor.rest())) {
      this.locate(item);
      verb = this.action(table, item, verb);
    }
  }

  /** De `ALTER INDEX`, solo el cambio de nombre. */
  private alterIndex(cursor: Cursor): void {
    if (this.block) return;
    cursor.take("IF", "EXISTS");
    const from = cursor.parts()?.parts.at(-1);
    if (from === undefined || !cursor.take("RENAME", "TO")) return;
    const to = cursor.identifier();
    if (to !== null) this.schema.renameIndex(from, to);
  }

  private alterType(cursor: Cursor): void {
    const from = cursor.tableName();
    if (!from || !cursor.take("RENAME", "TO")) return;
    const to = cursor.tableName();
    if (to) this.schema.renameType(from.name, keepSchema(from, to).name);
  }

  /** Una acción de `ALTER TABLE`. Devuelve su verbo: tras una coma puede no repetirse. */
  private action(table: Table, tokens: readonly Token[], previous: Verb): Verb {
    const cursor = new Cursor(tokens);
    if (cursor.take("ADD")) {
      this.add(table, cursor);
      return "add";
    }
    if (cursor.take("DROP")) return this.dropPart(table, cursor);
    if (cursor.take("ALTER")) this.alterColumn(table, cursor);
    else if (cursor.take("MODIFY")) this.modify(table, cursor, false);
    else if (cursor.take("CHANGE")) this.modify(table, cursor, true);
    else if (cursor.take("RENAME")) this.rename(table, cursor);
    else if (cursor.is("SET")) {
      if (cursor.is("SCHEMA", 1)) this.problem("statement", table.name);
    } else if (this.isOption(table, cursor, previous)) return null;
    else if (previous === "add") {
      this.add(table, cursor);
      return previous;
    } else if (previous !== null) {
      // SQL Server cambia de clase sin repetir `DROP`.
      if (cursor.is("COLUMN") || cursor.is("CONSTRAINT")) return this.dropPart(table, cursor);
      if (previous === "drop-column") this.dropColumn(table, cursor);
      else this.dropConstraint(table, cursor);
      return previous;
    } else this.problem("statement", table.name);
    return null;
  }

  /**
   * Si es una opción de la sentencia, que no cambia nada. Tras una coma puede ser otra columna de la
   * lista que se llama como una opción.
   */
  private isOption(table: Table, cursor: Cursor, previous: Verb): boolean {
    const first = cursor.peek();
    if (!first || !SILENT_ACTIONS.has(first.upper)) return false;
    if (previous === null) return true;
    const second = cursor.peek(1);
    if (!second) {
      // Sola, como `FORCE`: no hay columna sin tipo que añadir, pero sí que quitar.
      if (previous === "add") return true;
      if (previous === "drop-column") return !this.schema.column(table, first.text);
      return !table.named.has(first.text.toLowerCase());
    }
    if (second.kind === "string" || cursor.sign("=", 1) || cursor.sign("(", 1)) return true;
    if (/^\d/.test(second.text)) return true;
    return FOLLOWERS.get(first.upper)?.includes(second.upper) ?? true;
  }

  private add(table: Table, cursor: Cursor): void {
    const group = cursor.group();
    if (group) {
      this.tableItems(table, group);
      return;
    }
    const name = this.constraintName(cursor);
    if (name !== null || isTableConstraint(cursor)) {
      this.tableConstraint(table, cursor, name);
      return;
    }
    cursor.take("COLUMN");
    if (cursor.take("IF", "NOT", "EXISTS")) {
      const written = cursor.peek()?.text ?? "";
      if (this.schema.column(table, written)) return;
    }
    this.column(table, cursor);
  }

  private dropPart(table: Table, cursor: Cursor): Verb {
    if (cursor.take("CONSTRAINT") || cursor.take("FOREIGN", "KEY")) {
      this.dropConstraint(table, cursor);
      return "drop-constraint";
    }
    if (cursor.take("PRIMARY", "KEY")) {
      if (table.primary) table.primary.dead = true;
    } else if (namesIndex(cursor) && (cursor.take("INDEX") || cursor.take("KEY"))) {
      this.schema.dropIndex(cursor.identifier() ?? "", table);
    } else if (!["CHECK", "DEFAULT", "PARTITION"].some((word) => cursor.is(word))) {
      cursor.take("COLUMN");
      this.dropColumn(table, cursor);
      return "drop-column";
    }
    return null;
  }

  private dropColumn(table: Table, cursor: Cursor): void {
    const ifExists = cursor.take("IF", "EXISTS");
    const name = cursor.identifier();
    if (name === null) {
      this.problem("statement", table.name);
      return;
    }
    const column = this.schema.column(table, name);
    if (column) this.schema.dropColumn(table, column);
    else if (!ifExists && !table.truncated) this.problem("missing", table.name);
  }

  private dropConstraint(table: Table, cursor: Cursor): void {
    const ifExists = cursor.take("IF", "EXISTS");
    const name = cursor.identifier();
    if (name === null) {
      this.problem("statement", table.name);
      return;
    }
    const cascade = cursor.rest().some(({ upper }) => upper === "CASCADE");
    const found = this.schema.dropNamed(table, name, cascade);
    if (!found && !ifExists && !table.truncated) this.problem("missing", table.name);
  }

  /** El de PostgreSQL, por partes; el de SQL Server, con el tipo entero. */
  private alterColumn(table: Table, cursor: Cursor): void {
    if (cursor.is("CONSTRAINT") || cursor.is("INDEX")) return;
    cursor.take("COLUMN");
    const column = this.existing(table, cursor);
    if (!column) return;
    if (cursor.take("TYPE") || cursor.take("SET", "DATA", "TYPE")) this.retype(column, cursor);
    else if (cursor.take("SET", "NOT", "NULL")) column.nullable = false;
    else if (cursor.take("DROP", "NOT", "NULL")) column.nullable = true;
    else if (!["SET", "DROP", "ADD", "RESET", "RESTART"].some((word) => cursor.is(word))) {
      if (!this.retype(column, cursor)) {
        this.problem("statement", table.name);
        return;
      }
      column.nullable = true;
      this.columnRules(table, column, cursor);
    }
  }

  /** `MODIFY` y `CHANGE` de MySQL: la columna se vuelve a describir entera. */
  private modify(table: Table, cursor: Cursor, renames: boolean): void {
    cursor.take("COLUMN");
    const column = this.existing(table, cursor);
    if (!column) return;
    if (renames) {
      const name = cursor.identifier();
      if (name === null) {
        this.problem("statement", table.name);
        return;
      }
      this.schema.renameColumn(table, column, name);
    }
    if (!this.retype(column, cursor)) {
      this.problem("statement", table.name);
      return;
    }
    column.nullable = true;
    this.columnRules(table, column, cursor);
  }

  private existing(table: Table, cursor: Cursor): Column | null {
    const name = cursor.identifier();
    const column = name === null ? undefined : this.schema.column(table, name);
    if (!column && !table.truncated) this.problem("missing", table.name);
    return column ?? null;
  }

  private retype(column: Column, cursor: Cursor): boolean {
    const { name, suffix } = cursor.type();
    if (name === "") return false;
    column.type = this.schema.type(name);
    column.suffix = suffix;
    return true;
  }

  private rename(table: Table, cursor: Cursor): void {
    // `RENAME key TO clave` es una columna; `RENAME KEY a TO b`, un índice.
    const isColumn = cursor.is("TO", 1) && cursor.peek(3) === undefined;
    const isIndex = !isColumn && (cursor.take("INDEX") || cursor.take("KEY"));
    if (isIndex || cursor.take("CONSTRAINT")) {
      const from = cursor.identifier() ?? "";
      cursor.take("TO");
      const to = cursor.identifier();
      if (to === null) return;
      if (isIndex) this.schema.renameIndex(from, to);
      this.schema.renameConstraint(table, from, to);
      return;
    }
    if (cursor.take("TO") || cursor.take("AS")) {
      this.renameTable(table, cursor.tableName());
      return;
    }
    // `RENAME a TO b` es una columna; `RENAME b`, la tabla.
    if (!cursor.take("COLUMN") && !cursor.is("TO", 1)) {
      this.renameTable(table, cursor.tableName());
      return;
    }
    const column = this.existing(table, cursor);
    cursor.take("TO");
    const name = cursor.identifier();
    if (column && name !== null) this.schema.renameColumn(table, column, name);
  }

  private renameTable(table: Table, ref: Ref | null): void {
    if (!ref) {
      this.problem("statement", table.name);
      return;
    }
    const next = keepSchema(table, ref);
    const other = this.schema.taken(next);
    if (other && other !== table) {
      this.problem("twice", next.name);
      return;
    }
    this.schema.rename(table, next);
  }

  /** `RENAME TABLE a TO b, c TO d` de MySQL. */
  private renameTables(cursor: Cursor): void {
    if (!cursor.take("TABLE")) return;
    for (const item of commaItems(cursor.rest())) {
      const part = new Cursor(item);
      const from = part.tableName();
      if (!from || !part.take("TO")) {
        this.problem("statement");
        return;
      }
      const table = this.schema.find(from);
      if (table) this.renameTable(table, part.tableName());
      else if (!this.schema.isIgnored(from)) this.problem("unseen", from.name);
    }
  }

  /** `DROP INDEX a, b`, `DROP INDEX a ON t` o el antiguo `DROP INDEX t.a`. */
  private dropIndex(cursor: Cursor): void {
    cursor.take("CONCURRENTLY");
    cursor.take("IF", "EXISTS");
    for (const item of commaItems(cursor.rest())) {
      const part = new Cursor(item);
      const parts = part.parts()?.parts;
      if (!parts) continue;
      const on = part.take("ON") ? part.tableName() : null;
      // `t.a`: si lo de delante es una tabla y no un esquema.
      const owner = on ?? (parts.length === 2 ? refOf(parts.slice(0, 1), false) : null);
      const table = owner ? this.schema.find(owner) : undefined;
      if (!on || table) this.schema.dropIndex(parts.at(-1) ?? "", table);
    }
  }

  private drop(cursor: Cursor): void {
    if (cursor.take("INDEX")) {
      this.dropIndex(cursor);
      return;
    }
    if (cursor.take("SCHEMA")) {
      this.dropSchemas(cursor);
      return;
    }
    // En MySQL es lo mismo que un esquema; en los demás, otra base de datos, con otras tablas.
    if (cursor.take("DATABASE")) {
      if (this.schema.mysql) this.dropSchemas(cursor);
      return;
    }
    const temporary = cursor.take("TEMPORARY");
    if (!cursor.take("TABLE")) return;
    cursor.take("IF", "EXISTS");
    for (const item of commaItems(cursor.rest())) {
      const ref = new Cursor(item).tableName();
      if (!ref) {
        this.problem("statement");
        return;
      }
      if (this.schema.dropTemporary(ref) || temporary) continue;
      // Borrar lo que no está deja el esquema igual.
      const table = this.schema.find(ref);
      if (table) this.schema.drop(table);
    }
  }

  /**
   * Con `CASCADE` se lleva sus tablas. Sin él, un esquema con tablas no se puede borrar, salvo en
   * MySQL, donde no existe esa palabra: allí se van las que se escriben con ese esquema.
   */
  private dropSchemas(cursor: Cursor): void {
    cursor.take("IF", "EXISTS");
    const rest = cursor.rest();
    const has = (word: string) => rest.some(({ upper }) => upper === word);
    const cascades = has("CASCADE");
    if (!cascades && (has("RESTRICT") || !this.schema.mysql)) return;
    for (const item of commaItems(rest)) {
      const name = new Cursor(item).identifier();
      if (name === null) continue;
      // Delante de un nombre cualquiera, `refOf` sabe cuál es el esquema por defecto.
      const { schema } = refOf([name, ""], false);
      // En MySQL, una tabla sin esquema no se sabe de cuál es.
      if (cascades || schema !== null) this.schema.dropSchema(schema);
    }
  }

  /** De `EXEC`, `sp_rename`, que es como renombra SQL Server. El SQL en una cadena solo se dice. */
  private execute(cursor: Cursor): void {
    const dynamic = cursor.sign("(");
    const called = cursor.tableName()?.name.toLowerCase() ?? "";
    if (!called.endsWith("sp_rename")) {
      const runs = dynamic || called.endsWith("sp_executesql");
      if (runs && hidesSql(cursor.tokens)) this.problem("statement");
      return;
    }
    const [object, name, type] = commaItems(cursor.rest()).map(
      (item) => item.find(({ kind }) => kind === "string")?.text,
    );
    const kind = type?.toUpperCase() ?? "OBJECT";
    if (kind !== "OBJECT" && kind !== "COLUMN" && kind !== "INDEX") return;
    const path = new Cursor(tokensOf((object ?? "").slice(0, 1_000))).parts()?.parts;
    const next = new Cursor(tokensOf((name ?? "").slice(0, 1_000))).parts();
    if (!path || !next) {
      this.problem("statement");
      return;
    }
    if (kind === "INDEX") {
      this.schema.renameIndex(path.at(-1) ?? "", next.parts.at(-1) ?? "");
      return;
    }
    const owner = kind === "COLUMN" ? path.slice(0, -1) : path;
    const ref = refOf(owner, false);
    const table = this.schema.find(ref);
    if (kind === "OBJECT") {
      // Si no es una tabla, es una restricción o un índice.
      if (table) this.renameTable(table, refOf(next.parts, false));
      return;
    }
    if (!table) {
      this.problem("unseen", ref.name);
      return;
    }
    const column = this.schema.column(table, path.at(-1) ?? "");
    if (column) this.schema.renameColumn(table, column, next.parts.at(-1) ?? "");
    else if (!table.truncated) this.problem("missing", table.name);
  }
}

/** Un nombre entre comillas invertidas, `AUTO_INCREMENT` o `ENGINE=InnoDB`. */
const isMysql = (tokens: readonly Token[], text: string): boolean =>
  tokens.some(({ kind, upper, start }, at) =>
    kind === "name"
      ? text.charAt(start) === "`"
      : upper === "AUTO_INCREMENT" ||
        (upper === "ENGINE" &&
          isSign(tokens[at + 1], "=") &&
          ENGINES.has(tokens[at + 2]?.upper ?? "")),
  );

/** Si una cadena lleva dentro SQL que toca las tablas. */
const hidesSql = (tokens: readonly Token[]): boolean =>
  tokens.some(({ kind, text }) => kind === "string" && TOUCHES_TABLES.test(text));

/** Renombrada sin esquema, se queda en el suyo. */
function keepSchema(from: Ref, to: Ref): Ref {
  if (to.schema !== null || from.schema === null) return to;
  return { name: `${from.schema}.${to.name}`, schema: from.schema, quoted: to.quoted };
}

/**
 * `INDEX ix CLUSTERED …`, `INDEX ix UNIQUE NONCLUSTERED …`, `INDEX ix HASH (…)` o
 * `INDEX ix UNIQUE (…)`, de SQL Server. Solo con `INDEX`: una columna sí puede llamarse `key`.
 */
function isInlineIndex(cursor: Cursor): boolean {
  if (!cursor.is("INDEX") || !isNameToken(cursor.peek(1))) return false;
  const isUnique = cursor.is("UNIQUE", 2);
  const at = isUnique ? 3 : 2;
  return (
    CLUSTERING.some((word) => cursor.is(word, at)) ||
    (cursor.is("HASH", at) && cursor.sign("(", at + 1)) ||
    (isUnique && cursor.sign("(", at))
  );
}

/** Si lo que empieza aquí es una restricción y no una columna. */
function isTableConstraint(cursor: Cursor): boolean {
  if (cursor.is("PRIMARY")) return cursor.is("KEY", 1);
  if (cursor.is("FOREIGN")) return cursor.is("KEY", 1);
  if (cursor.is("CHECK")) return cursor.sign("(", 1);
  if (cursor.is("DEFAULT")) return true;
  if (cursor.is("EXCLUDE")) return cursor.is("USING", 1) || cursor.sign("(", 1);
  if (cursor.is("FULLTEXT") || cursor.is("SPATIAL")) {
    return cursor.is("KEY", 1) || cursor.is("INDEX", 1) || isIndex(cursor);
  }
  if (cursor.is("UNIQUE")) {
    const isNulls = cursor.is("DISTINCT", 2) || (cursor.is("NOT", 2) && cursor.is("DISTINCT", 3));
    return (
      INDEX_WORDS.some((word) => cursor.is(word, 1)) ||
      (cursor.is("NULLS", 1) && isNulls) ||
      isIndex(cursor)
    );
  }
  // `PERIOD FOR SYSTEM_TIME (a, b)`.
  if (cursor.is("PERIOD") && cursor.is("FOR", 1) && cursor.sign("(", 3)) return true;
  if (isInlineIndex(cursor)) return true;
  return (cursor.is("KEY") || cursor.is("INDEX") || cursor.is("PERIOD")) && isIndex(cursor);
}

/** En `DROP KEY u` se nombra un índice; en `DROP key`, `key` es la columna. */
const namesIndex = (cursor: Cursor): boolean =>
  cursor.peek(1) !== undefined && !cursor.is("CASCADE", 1) && !cursor.is("RESTRICT", 1);

/**
 * `KEY (a)` y `KEY nombre (a)` son índices; `key varchar(10)`, una columna: lo que distingue es que
 * entre los paréntesis de un tipo va un número.
 */
function isIndex(cursor: Cursor): boolean {
  let at = 1;
  // `key enum('a','b')` y `key geometry(Point, 4326)`: ahí va un tipo y no el nombre del índice.
  if (cursor.is("ENUM", at) || cursor.is("SET", at)) return false;
  const isShape = cursor.is("GEOMETRY", at) || cursor.is("GEOGRAPHY", at);
  if (isShape && SHAPES.has(cursor.peek(at + 2)?.upper ?? "")) return false;
  if (COLUMN_RULES.some((word) => cursor.is(word, at))) return false;
  if (!cursor.sign("(", at)) at += 1;
  // `INDEX ix NONCLUSTERED (…)` o `CLUSTERED COLUMNSTORE`: como mucho dos palabras.
  for (let word = 0; word < 2 && INDEX_WORDS.some((name) => cursor.is(name, at)); word += 1)
    at += 1;
  if (cursor.is("USING", at)) at += 2;
  if (!cursor.sign("(", at)) return false;
  const inside = cursor.peek(at + 1);
  return !isSign(inside, ")") && !/^(?:\d|max$)/i.test(inside?.text ?? "");
}
