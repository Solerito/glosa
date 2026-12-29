// Las tablas de un esquema SQL mientras se aplican sus sentencias. Las claves apuntan a columnas y no
// a sus nombres: así renombrar no obliga a recorrer nada, y lo borrado se nota al acabar.
import type { DataEntity, EntityRelation } from "../../model/project";
import { MAX_FIELDS, MAX_NAME, type Report } from "./report";

/** Un nombre de tabla tal como se escribe, con el esquema si no es el de por defecto. */
export interface Ref {
  /** Con el esquema delante, si lo lleva. */
  name: string;
  schema: string | null;
  quoted: boolean;
}

export interface Column {
  id: number;
  name: string;
  /** El tipo se comparte, para que `ALTER TYPE … RENAME` llegue a sus columnas. */
  type: { name: string };
  /** Lo que va detrás del tipo: `(10,2)`, `[]`. */
  suffix: string;
  nullable: boolean;
  dropped: boolean;
}

export type Constraint = { dead: boolean } & (
  | { kind: "primary" | "unique"; columns: Column[] }
  | {
      kind: "foreign";
      columns: Column[];
      /** La tabla a la que apunta, si ya existía. */
      target: Table | null;
      ref: Ref;
      /** `[]`: su clave primaria. */
      to: { column: Column | null; name: string }[];
      report: Report;
      start: number;
      end: number;
      /** Cuántas claves se habían quitado con `CASCADE` al ponerla. */
      born: number;
    }
  /** `CHECK`, `DEFAULT` con nombre…: solo para saber que existe cuando se borre. */
  | { kind: "other" }
);

export interface Table extends Ref {
  columns: Column[];
  byName: Names<Column>;
  live: number;
  constraints: Constraint[];
  /** Por nombre en minúsculas. */
  named: Map<string, Constraint>;
  primary: Constraint | null;
  /**
   * Las claves quitadas con `CASCADE`, por sus columnas (y `primary`), con su orden: se llevan las
   * ajenas puestas antes.
   */
  cascaded: Map<string, number>;
  dropped: boolean;
  /** Le faltan columnas, por el tope o por copiarlas de otra: que no aparezcan no es un aviso. */
  truncated: boolean;
  report: Report;
  start: number;
  end: number;
}

/** Los nombres sin comillas no distinguen mayúsculas. */
class Names<T extends { name: string; quoted?: boolean }> {
  private readonly exact = new Map<string, T>();
  private readonly lower = new Map<string, T>();

  get(name: string): T | undefined {
    return this.exact.get(name) ?? this.lower.get(name.toLowerCase());
  }

  /** La que impide crear `ref`: dos con comillas y distintas mayúsculas son dos. */
  taken({ name, quoted }: Ref): T | undefined {
    const same = this.exact.get(name);
    if (same) return same;
    const other = this.lower.get(name.toLowerCase());
    return other && !(quoted && other.quoted) ? other : undefined;
  }

  set(item: T): void {
    this.exact.set(item.name, item);
    this.lower.set(item.name.toLowerCase(), item);
  }

  delete(item: T): void {
    if (this.exact.get(item.name) === item) this.exact.delete(item.name);
    const lower = item.name.toLowerCase();
    if (this.lower.get(lower) === item) this.lower.delete(lower);
  }
}

export class SqlSchema {
  private readonly tables = new Names<Table>();
  /** Las que hay de cada esquema, en minúsculas: `DROP SCHEMA` se las lleva sin mirarlas todas. */
  private readonly schemas = new Map<string | null, Set<Table>>();
  private readonly created: Table[] = [];
  private readonly types = new Map<string, { name: string }>();
  /** Los índices únicos, por nombre en minúsculas: `DROP INDEX` no siempre dice la tabla. */
  private readonly indexes = new Map<string, { table: Table; constraint: Constraint }>();
  /** Las que no caben y las temporales: lo que se haga con ellas no es un aviso. */
  private readonly ignored = new Set<string>();
  /** Las temporales del archivo: mientras duran, tapan a la que se llama igual. */
  private readonly temporaries = new Set<string>();
  private live = 0;
  private columns = 0;
  private cascades = 0;
  private readonly maxTables: number;
  /** Se ha visto algo que solo escribe MySQL. */
  mysql = false;

  constructor(maxTables: number) {
    this.maxTables = maxTables;
  }

  find(ref: Ref): Table | undefined {
    return this.temporaries.has(ref.name.toLowerCase()) ? undefined : this.tables.get(ref.name);
  }

  shadow(ref: Ref): void {
    this.temporaries.add(ref.name.toLowerCase());
  }

  /** Si había una temporal con ese nombre, era esa la que se borraba. */
  dropTemporary(ref: Ref): boolean {
    return this.temporaries.delete(ref.name.toLowerCase());
  }

  /** Las temporales no pasan de un archivo a otro. */
  forgetTemporaries(): void {
    this.temporaries.clear();
  }

  taken(ref: Ref): Table | undefined {
    return this.tables.taken(ref);
  }

  ignore(ref: Ref): void {
    this.ignored.add(ref.name.toLowerCase());
  }

  isIgnored(ref: Ref): boolean {
    const name = ref.name.toLowerCase();
    return this.ignored.has(name) || this.temporaries.has(name);
  }

  /** `null` si ya no caben más. */
  create(ref: Ref, report: Report, start: number, end: number): Table | null {
    if (this.live >= this.maxTables) {
      this.ignore(ref);
      report.limit({ limit: "entities" });
      return null;
    }
    const table: Table = {
      ...ref,
      columns: [],
      byName: new Names(),
      live: 0,
      constraints: [],
      named: new Map(),
      primary: null,
      cascaded: new Map(),
      dropped: false,
      truncated: false,
      report,
      start,
      end,
    };
    this.live += 1;
    this.created.push(table);
    this.tables.set(table);
    this.place(table);
    this.ignored.delete(ref.name.toLowerCase());
    return table;
  }

  drop(table: Table): void {
    table.dropped = true;
    this.live -= 1;
    this.tables.delete(table);
    this.schemas.get(table.schema?.toLowerCase() ?? null)?.delete(table);
  }

  /** `null`, el de por defecto. */
  dropSchema(schema: string | null): void {
    for (const table of this.schemas.get(schema?.toLowerCase() ?? null) ?? []) this.drop(table);
  }

  rename(table: Table, ref: Ref): void {
    this.tables.delete(table);
    this.schemas.get(table.schema?.toLowerCase() ?? null)?.delete(table);
    Object.assign(table, ref);
    this.tables.set(table);
    this.place(table);
  }

  private place(table: Table): void {
    const key = table.schema?.toLowerCase() ?? null;
    const found = this.schemas.get(key);
    if (found) found.add(table);
    else this.schemas.set(key, new Set([table]));
  }

  type(name: string): { name: string } {
    let type = this.types.get(name);
    if (!type) {
      type = { name };
      this.types.set(name, type);
    }
    return type;
  }

  renameType(from: string, to: string): void {
    const type = this.types.get(from);
    if (!type) return;
    this.types.delete(from);
    type.name = to;
    this.types.set(to, type);
  }

  column(table: Table, name: string): Column | undefined {
    return table.byName.get(name);
  }

  /** `null` si ya no caben más. */
  addColumn(
    table: Table,
    name: string,
    type: string,
    suffix: string,
    report: Report,
  ): Column | null {
    if (table.live >= MAX_FIELDS) {
      table.truncated = true;
      report.limit({ limit: "entity-fields" });
      return null;
    }
    this.columns += 1;
    const column: Column = {
      id: this.columns,
      name,
      type: this.type(type),
      suffix,
      nullable: true,
      dropped: false,
    };
    table.live += 1;
    table.columns.push(column);
    table.byName.set(column);
    return column;
  }

  dropColumn(table: Table, column: Column): void {
    column.dropped = true;
    table.live -= 1;
    table.byName.delete(column);
  }

  renameColumn(table: Table, column: Column, name: string): void {
    table.byName.delete(column);
    column.name = name;
    table.byName.set(column);
  }

  /** `false` si no hay ninguna con ese nombre. */
  dropNamed(table: Table, name: string, cascade: boolean): boolean {
    const key = name.toLowerCase();
    const constraint = table.named.get(key);
    if (!constraint) return false;
    constraint.dead = true;
    table.named.delete(key);
    if (cascade && (constraint.kind === "primary" || constraint.kind === "unique")) {
      this.cascades += 1;
      table.cascaded.set(setKey(constraint.columns.map(({ id }) => id)), this.cascades);
      if (constraint.kind === "primary") table.cascaded.set("primary", this.cascades);
    }
    return true;
  }

  /** El índice único con ese nombre, si sigue puesto. */
  private index(name: string): { table: Table; constraint: Constraint } | undefined {
    const found = this.indexes.get(name.toLowerCase());
    return found && !found.table.dropped && isAlive(found.constraint) ? found : undefined;
  }

  addIndex(table: Table, columns: Column[], name: string | null): void {
    // Con `IF NOT EXISTS`, se queda el primero.
    if (name !== null && this.index(name)) return;
    const constraint: Constraint = { kind: "unique", columns, dead: false };
    const used = name ?? [table.name, ...columns.map((column) => column.name), "idx"].join("_");
    this.constrain(table, constraint, used);
    if (name !== null) this.indexes.set(name.toLowerCase(), { table, constraint });
  }

  /**
   * `DROP INDEX`. Con `ON tabla` vale también para un `UNIQUE KEY` de MySQL; sin ella, solo para
   * los creados con `CREATE UNIQUE INDEX`. Si no es único, no hay nada que quitar.
   */
  dropIndex(name: string, table: Table | undefined): void {
    const constraint = table ? table.named.get(name.toLowerCase()) : this.index(name)?.constraint;
    if (constraint?.kind === "unique") constraint.dead = true;
  }

  renameIndex(from: string, to: string): void {
    const found = this.index(from);
    if (!found) return;
    this.indexes.delete(from.toLowerCase());
    this.indexes.set(to.toLowerCase(), found);
    this.renameConstraint(found.table, from, to);
  }

  renameConstraint(table: Table, from: string, to: string): void {
    const constraint = table.named.get(from.toLowerCase());
    if (!constraint) return;
    table.named.delete(from.toLowerCase());
    table.named.set(to.toLowerCase(), constraint);
  }

  /**
   * `name` es el escrito o, si no tiene, el que le pondría PostgreSQL. Una restricción escrita con
   * el nombre de otra del mismo tipo es la misma: así la repite un bloque `DO`.
   */
  constrain(table: Table, constraint: Constraint, name: string | null): void {
    if (name !== null) {
      const old = table.named.get(name.toLowerCase());
      const stays = old?.kind === constraint.kind && isAlive(old);
      // Si su tabla de destino se ha borrado, la clave se fue con ella.
      if (stays && !(old.kind === "foreign" && old.target?.dropped)) return;
    }
    table.constraints.push(constraint);
    if (constraint.kind === "foreign") constraint.born = this.cascades;
    if (constraint.kind === "primary") {
      table.primary = constraint;
      // Borrar luego la clave no quita el `NOT NULL`.
      for (const column of constraint.columns) column.nullable = false;
    }
    let used = name;
    if (used === null && constraint.kind !== "other") {
      const suffix = { primary: "pkey", unique: "key", foreign: "fkey" }[constraint.kind];
      const columns = constraint.kind === "primary" ? [] : constraint.columns;
      used = [table.name, ...columns.map((column) => column.name), suffix].join("_");
    }
    if (used !== null && used.length <= MAX_NAME) table.named.set(used.toLowerCase(), constraint);
    // MySQL llama a un índice único sin nombre como a su primera columna.
    if (name === null && constraint.kind === "unique") {
      const first = constraint.columns[0]?.name.toLowerCase();
      if (first !== undefined && !table.named.has(first)) table.named.set(first, constraint);
    }
  }

  entities(): DataEntity[] {
    const alive = this.created.filter((table) => !table.dropped);
    const keys = new Map(alive.map((table) => [table, keysOf(table)]));
    return alive.map((table) => {
      const { primary, single, sets, unique } = keys.get(table) as Keys;
      const relations: EntityRelation[] = [];
      const seen = new Set<string>();
      for (const constraint of table.constraints) {
        if (constraint.kind !== "foreign" || !isAlive(constraint)) continue;
        const relation = this.relation(constraint, keys);
        if (!relation) continue;
        const ids = constraint.columns.map(({ id }) => id);
        relation.cardinality =
          ids.some((id) => single.has(id)) || sets.has(setKey(ids)) ? "one-to-one" : "one-to-many";
        // La misma clave ajena puesta dos veces se enseña una.
        const same = JSON.stringify(relation);
        if (seen.has(same)) continue;
        seen.add(same);
        relations.push(relation);
      }
      return {
        name: table.name,
        source: "sql",
        fields: table.columns
          .filter((column) => !column.dropped)
          .map((column) => ({
            name: column.name,
            type: `${column.type.name}${column.suffix}`,
            nullable: column.nullable && !primary.has(column.id),
            primaryKey: primary.has(column.id),
            unique: unique.has(column.id),
          })),
        relations,
        at: { path: table.report.path, span: table.report.span(table.start, table.end) },
      };
    });
  }

  private relation(
    foreign: Extract<Constraint, { kind: "foreign" }>,
    keys: ReadonlyMap<Table, Keys>,
  ): EntityRelation | null {
    const { columns, ref } = foreign;
    // Una copia que ha ocupado el sitio de la borrada, como al rehacer una tabla en SQLite.
    const target = foreign.target?.dropped
      ? this.tables.get(foreign.target.name)
      : (foreign.target ?? this.tables.get(ref.name));
    if (!target) {
      // Con `CASCADE`, borrar la tabla se lleva la clave.
      const { report, start, end } = foreign;
      if (!foreign.target && !this.isIgnored(ref)) report.add("foreign", start, end, ref.name);
      return null;
    }
    const toFields = this.referenced(foreign, target, keys);
    if (!toFields) return null;
    return {
      toEntity: target.name,
      fromFields: columns.map(({ name }) => name),
      toFields,
      cardinality: "one-to-many",
    };
  }

  /** Los campos de destino, o `null` si ya no hay a qué apuntar. */
  private referenced(
    foreign: Extract<Constraint, { kind: "foreign" }>,
    target: Table,
    keys: ReadonlyMap<Table, Keys>,
  ): string[] | null {
    const { columns, to, born, report, start, end } = foreign;
    const gone = (key: string) => (target.cascaded.get(key) ?? 0) > born;
    if (to.length === 0) {
      // La clave a la que apuntaba se ha quitado, o se ha ido con sus columnas.
      if (gone("primary") || (target.primary && !isAlive(target.primary))) return null;
      const primary = keys.get(target)?.primaryNames ?? [];
      return primary.length === columns.length ? [...primary] : [];
    }
    const names: string[] = [];
    const ids: number[] = [];
    for (const { column, name } of to) {
      let now = column && this.column(target, column.name) === column ? column : undefined;
      if (!now) {
        // Borrada la columna apuntada, la clave se fue con ella.
        if (column?.dropped && target === foreign.target) return null;
        now = this.column(target, name);
      }
      if (now) ids.push(now.id);
      else if (!target.truncated) {
        report.add("missing", start, end, target.name);
        return null;
      }
      names.push(now?.name ?? name);
    }
    return gone(setKey(ids)) ? null : names;
  }
}

interface Keys {
  primary: Set<number>;
  primaryNames: string[];
  /** Columnas únicas por sí solas, o que son toda la clave. */
  single: Set<number>;
  /** Las declaradas únicas por sí solas. */
  unique: Set<number>;
  /** Los conjuntos de columnas únicos. */
  sets: Set<string>;
}

const setKey = (ids: number[]): string => [...new Set(ids)].sort((a, b) => a - b).join(" ");

const isAlive = (constraint: Constraint): boolean =>
  !constraint.dead &&
  (constraint.kind === "other" || constraint.columns.every((column) => !column.dropped));

function keysOf(table: Table): Keys {
  const keys: Keys = {
    primary: new Set(),
    primaryNames: [],
    single: new Set(),
    unique: new Set(),
    sets: new Set(),
  };
  for (const constraint of table.constraints) {
    if (constraint.kind !== "primary" && constraint.kind !== "unique") continue;
    if (!isAlive(constraint)) continue;
    const ids = constraint.columns.map(({ id }) => id);
    keys.sets.add(setKey(ids));
    if (ids.length === 1) keys.single.add(ids[0] as number);
    if (constraint.kind !== "primary") {
      if (ids.length === 1) keys.unique.add(ids[0] as number);
      continue;
    }
    keys.primary = new Set(ids);
    keys.primaryNames = constraint.columns.map(({ name }) => name);
  }
  return keys;
}
