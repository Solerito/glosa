// Los esquemas dentro del análisis entero (2.6): lo que llega al modelo, a `files` y a los avisos.
import { describe, expect, it } from "vitest";
import { readStoredProject } from "../src";
import { analyze, fixtureFiles } from "./analyze-helpers";
import { describeEntities } from "./schema-helpers";

const A = "export const a = 1;\n";
const statuses = (files: { path: string; status: { kind: string } }[]) =>
  Object.fromEntries(files.map(({ path, status }) => [path, status.kind]));

describe("análisis con esquemas", () => {
  it("las tablas salen en el modelo, que se guarda y se vuelve a abrir", async () => {
    const stored = await analyze(fixtureFiles("db-basic"));
    const { model } = stored;

    expect(describeEntities(model.entities)).toEqual([
      "users",
      "  id serial pk",
      "  email varchar(255) uq",
      "  created_at timestamp",
      "loans",
      "  id serial pk",
      "  user_id integer",
      "  reviewer_id integer null",
      "  user_id => users.id 1:N",
      "  reviewer_id => users.id 1:N",
      "Author",
      "  id Int pk",
      "  name String",
      "Book",
      "  id Int pk",
      "  title String",
      "  authorId Int",
      "  authorId => Author.id 1:N",
      "   => Tag. N:M",
      "Tag",
      "  id Int pk",
      "  label String uq",
    ]);
    expect(model.entities.map(({ source }) => source)).toEqual([
      "sql",
      "sql",
      "prisma",
      "prisma",
      "prisma",
    ]);
    expect(model.diagnostics).toEqual([]);
    expect(new Set(Object.values(statuses(model.files)))).toEqual(new Set(["analyzed"]));
    const copy = JSON.parse(JSON.stringify(stored)) as unknown;
    expect(readStoredProject(copy)).toEqual({ ok: true, project: stored });
  });

  it("los avisos llegan, y el archivo queda a medias y no como saltado", async () => {
    const { model, sources } = await analyze({
      "a.ts": A,
      "db/ok.sql": "CREATE TABLE a (id int);",
      "other/bad.sql": "ALTER TABLE nope ADD x int;",
      "queries/select.sql": "SELECT 1;",
    });

    expect(statuses(model.files)).toEqual({
      "a.ts": "analyzed",
      "db/ok.sql": "analyzed",
      "other/bad.sql": "partial",
      "queries/select.sql": "analyzed",
    });
    expect(sources.map(([path]) => path)).toContain("db/ok.sql");
    expect(model.diagnostics).toEqual([
      {
        severity: "warning",
        code: "schema-unsupported",
        params: {
          path: "other/bad.sql",
          problem: "tabla que no se ha visto crear",
          table: "nope",
        },
        at: { path: "other/bad.sql", span: expect.objectContaining({ startLine: 1 }) },
      },
    ]);
  });

  it("el ejemplo: sus cinco tablas, con una N:M y una de uno a uno", async () => {
    const { model } = await analyze(fixtureFiles("sample"));

    expect(describeEntities(model.entities)).toEqual([
      "Customer",
      "  id Int pk",
      "  name String",
      "  phone String uq",
      "Bike",
      "  id Int pk",
      "  serialNumber String uq",
      "  brand String",
      "  ownerId Int",
      "  ownerId => Customer.id 1:N",
      "Appointment",
      "  id Int pk",
      "  bikeId Int",
      "  startsAt DateTime",
      "  minutes Int",
      "  status AppointmentStatus",
      "  notes String null",
      "  bikeId => Bike.id 1:N",
      "   => Part. N:M",
      "Part",
      "  id Int pk",
      "  sku String uq",
      "  name String",
      "  priceCents Int",
      "  stock Int",
      "  minStock Int",
      "Invoice",
      "  id Int pk",
      "  appointmentId Int uq",
      "  netCents Int",
      "  totalCents Int",
      "  issuedAt DateTime",
      "  appointmentId => Appointment.id 1:1",
    ]);
  });

  it("sin Prisma ni SQL, ninguna tabla y ningún aviso", async () => {
    const { model } = await analyze({ "a.ts": A });

    expect(model.entities).toEqual([]);
    expect(model.diagnostics).toEqual([]);
  });

  it("una clave escrita como nombre se tapa y se cuenta", async () => {
    const key = `ghp_${"a1B2c3D4e5".repeat(4)}`;
    const { model } = await analyze({
      "a.ts": A,
      "s.sql": `CREATE TABLE "${key}" (id int PRIMARY KEY, "${key}" int REFERENCES "${key}");
        ALTER TABLE "${key}" DROP COLUMN nope;`,
    });

    expect(JSON.stringify([model.entities, model.diagnostics])).not.toContain(key);
    expect(model.entities[0]?.name).toBe("***");
    expect(model.entities[0]?.relations[0]?.toEntity).toBe("***");
    expect(model.diagnostics.map(({ code }) => code)).toContain("secret-redacted");
  });
});
