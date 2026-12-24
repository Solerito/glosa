// El probador de la 2.6: SQL y Prisma como los escriben las herramientas, secuencias de
// migraciones, valores centinela, entradas hostiles y propiedades. Lo esperado está escrito a mano.
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { buildDiagram, readStoredProject } from "../src";
import { analyze } from "./analyze-helpers";
import { ONE_SECOND } from "./readme-helpers";
import { describeDiagnostics, describeEntities, prisma, read, sql } from "./schema-helpers";

const MB = 1_048_576;

/** Las tablas y los avisos de varios archivos. */
function project(files: Record<string, string>) {
  const { entities, diagnostics } = read(files);
  return { tables: describeEntities(entities), problems: describeDiagnostics(diagnostics) };
}

const lines = (...rows: string[]) => rows.join("\n");

describe("volcados de herramientas", () => {
  it("R5 R9: pg_dump, con \\restrict, COPY, secuencias, identidad y particiones", () => {
    const dump = lines(
      "--",
      "-- PostgreSQL database dump",
      "--",
      "\\restrict aB3dEf9",
      "SET statement_timeout = 0;",
      "SELECT pg_catalog.set_config('search_path', '', false);",
      "CREATE TYPE public.role AS ENUM (",
      "    'admin',",
      "    'user'",
      ");",
      "CREATE TABLE public.users (",
      "    id integer NOT NULL,",
      "    email character varying(255) NOT NULL,",
      "    role public.role DEFAULT 'user'::public.role NOT NULL,",
      "    created_at timestamp(3) without time zone DEFAULT now(),",
      "    tags text[] DEFAULT ARRAY[]::text[],",
      "    total numeric(10,2) GENERATED ALWAYS AS ((1 + 2)) STORED,",
      "    CONSTRAINT users_check CHECK ((char_length((email)::text) > 1) AND (email <> ','::text))",
      ");",
      "ALTER TABLE public.users OWNER TO postgres;",
      "CREATE SEQUENCE public.users_id_seq AS integer START WITH 1 INCREMENT BY 1;",
      "ALTER SEQUENCE public.users_id_seq OWNED BY public.users.id;",
      "CREATE TABLE public.events (",
      "    id bigint NOT NULL,",
      "    user_id integer NOT NULL,",
      "    at date NOT NULL",
      ")",
      "PARTITION BY RANGE (at);",
      "ALTER TABLE public.events ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (",
      "    SEQUENCE NAME public.events_id_seq",
      "    START WITH 1",
      ");",
      "ALTER TABLE ONLY public.users ALTER COLUMN id SET DEFAULT nextval('public.users_id_seq'::regclass);",
      "COPY public.users (id, email, role, created_at, tags, total) FROM stdin;",
      "1\ta;b@x.test\tadmin\t\\N\t{}\t3.00",
      "2\tCREATE TABLE ghost (id int);\tuser\t\\N\t{}\t3.00",
      "\\.",
      "ALTER TABLE ONLY public.users",
      "    ADD CONSTRAINT users_email_key UNIQUE (email);",
      "ALTER TABLE ONLY public.users",
      "    ADD CONSTRAINT users_pkey PRIMARY KEY (id);",
      "ALTER TABLE ONLY public.events",
      "    ADD CONSTRAINT events_pkey PRIMARY KEY (id, at);",
      "ALTER TABLE public.events",
      "    ADD CONSTRAINT events_user_fk FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;",
      "\\unrestrict aB3dEf9",
    );

    expect(sql(dump)).toEqual({
      tables: [
        "users",
        "  id integer pk",
        "  email character varying(255) uq",
        "  role role",
        "  created_at timestamp(3) without time zone null",
        "  tags text[] null",
        "  total numeric(10,2) null",
        "events",
        "  id bigint pk",
        "  user_id integer",
        "  at date pk",
        "  user_id => users.id 1:N",
      ],
      problems: [],
    });
  });

  it("R5 R9: mysqldump, con comentarios condicionales, LOCK, INSERT con \\' y disparador", () => {
    const dump = lines(
      "/*!40101 SET @OLD_CHARACTER_SET_CLIENT=@@CHARACTER_SET_CLIENT */;",
      "DROP TABLE IF EXISTS `users`;",
      "CREATE TABLE `users` (",
      "  `id` int unsigned NOT NULL AUTO_INCREMENT,",
      "  `name` varchar(50) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL COMMENT 'it\\'s; (a), name',",
      "  `kind` enum('a','b;c') DEFAULT 'a',",
      "  `updated` timestamp(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),",
      "  `full` varchar(60) GENERATED ALWAYS AS (concat(`name`,_utf8mb4',')) VIRTUAL,",
      "  PRIMARY KEY (`id`),",
      "  UNIQUE KEY `uq_name` (`name`(20)),",
      "  KEY `idx_kind` (`kind`,`updated`) USING BTREE",
      ") ENGINE=InnoDB AUTO_INCREMENT=3 DEFAULT CHARSET=utf8mb4 COMMENT='x; y';",
      "LOCK TABLES `users` WRITE;",
      "/*!40000 ALTER TABLE `users` DISABLE KEYS */;",
      "INSERT INTO `users` VALUES (1,'O\\'Hara; CREATE TABLE z(a int);','a',now(),DEFAULT);",
      "/*!40000 ALTER TABLE `users` ENABLE KEYS */;",
      "UNLOCK TABLES;",
      "DELIMITER ;;",
      "/*!50003 CREATE*/ /*!50017 DEFINER=`r`@`%`*/ /*!50003 TRIGGER t BEFORE INSERT ON users",
      "FOR EACH ROW BEGIN SET @a = 1; END */;;",
      "DELIMITER ;",
      "CREATE TABLE `posts` (",
      "  `id` bigint NOT NULL,",
      "  `author` int unsigned NOT NULL,",
      "  PRIMARY KEY (`id`),",
      "  KEY `fk_author` (`author`),",
      "  CONSTRAINT `fk_author` FOREIGN KEY (`author`) REFERENCES `users` (`id`) ON DELETE SET NULL",
      ");",
    );

    expect(sql(dump)).toEqual({
      tables: [
        "users",
        "  id int unsigned pk",
        "  name varchar(50) uq",
        "  kind enum null",
        "  updated timestamp(6)",
        "  full varchar(60) null",
        "posts",
        "  id bigint pk",
        "  author int unsigned",
        "  author => users.id 1:N",
      ],
      problems: [],
    });
  });

  it("R5: el `.schema` de SQLite, con columnas sin tipo y añadidas", () => {
    const dump = lines(
      "CREATE TABLE IF NOT EXISTS \"users\"(id INTEGER PRIMARY KEY AUTOINCREMENT, name, born TEXT DEFAULT (datetime('now')), nick TEXT);",
      "CREATE TABLE pairs(a int, b int, PRIMARY KEY(a, b)) WITHOUT ROWID;",
      "CREATE TABLE child(a int, b int, FOREIGN KEY(a, b) REFERENCES pairs(a, b) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED);",
      "CREATE INDEX i ON users(nick);",
      "CREATE TRIGGER t AFTER DELETE ON users BEGIN DELETE FROM child; END;",
    );

    expect(sql(dump)).toEqual({
      tables: [
        "users",
        "  id INTEGER pk",
        "  name null",
        "  born TEXT null",
        "  nick TEXT null",
        "pairs",
        "  a int pk",
        "  b int pk",
        "child",
        "  a int null",
        "  b int null",
        "  a,b => pairs.a,b 1:N",
      ],
      problems: [],
    });
  });

  it("R5 R9: «Script as» de SSMS, con GO, valores por defecto aparte y columna calculada", () => {
    const script = lines(
      "USE [shop]",
      "GO",
      "/****** Object:  Table [dbo].[Customer] ******/",
      "SET ANSI_NULLS ON",
      "GO",
      "CREATE TABLE [dbo].[Customer](",
      "\t[Id] [int] IDENTITY(1,1) NOT FOR REPLICATION NOT NULL,",
      "\t[Name] [nvarchar](max) NULL,",
      "\t[Email] [nvarchar](256) COLLATE SQL_Latin1_General_CP1_CI_AS NOT NULL,",
      "\t[Upper]  AS (upper([Name])) PERSISTED,",
      " CONSTRAINT [PK_Customer] PRIMARY KEY CLUSTERED ",
      "(",
      "\t[Id] ASC",
      ")WITH (PAD_INDEX = OFF, STATISTICS_NORECOMPUTE = OFF) ON [PRIMARY],",
      " UNIQUE NONCLUSTERED ([Email] ASC) WITH (PAD_INDEX = OFF) ON [PRIMARY]",
      ") ON [PRIMARY] TEXTIMAGE_ON [PRIMARY]",
      "GO",
      "CREATE TABLE [sales].[Order](",
      "\t[Id] [uniqueidentifier] ROWGUIDCOL  NOT NULL,",
      "\t[CustomerId] [int] NOT NULL,",
      "\t[Total] [decimal](18, 2) NOT NULL",
      ") ON [PRIMARY]",
      "GO",
      "ALTER TABLE [sales].[Order] ADD  CONSTRAINT [DF_Id]  DEFAULT (newid()) FOR [Id]",
      "GO",
      "ALTER TABLE [sales].[Order]  WITH CHECK ADD  CONSTRAINT [FK_Order_Customer] FOREIGN KEY([CustomerId])",
      "REFERENCES [dbo].[Customer] ([Id])",
      "ON DELETE CASCADE",
      "GO",
      "ALTER TABLE [sales].[Order] CHECK CONSTRAINT [FK_Order_Customer]",
      "GO",
      "EXEC sys.sp_addextendedproperty @name=N'MS_Description', @value=N'CREATE TABLE ghost(a int)'",
      "GO",
    );

    expect(sql(script)).toEqual({
      tables: [
        "Customer",
        "  Id int pk",
        "  Name nvarchar(max) null",
        "  Email nvarchar(256) uq",
        "  Upper null",
        "sales.Order",
        "  Id uniqueidentifier",
        "  CustomerId int",
        "  Total decimal(18,2)",
        "  CustomerId => Customer.Id 1:N",
      ],
      problems: [],
    });
  });

  it("R9: Drizzle, con sus bloques DO y sus marcas", () => {
    expect(
      project({
        "drizzle/0000_init.sql": lines(
          'CREATE TABLE IF NOT EXISTS "users" (',
          '\t"id" serial PRIMARY KEY NOT NULL,',
          '\t"email" text NOT NULL,',
          '\tCONSTRAINT "users_email_unique" UNIQUE("email")',
          ");",
          "--> statement-breakpoint",
          'CREATE TABLE IF NOT EXISTS "posts" ("id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL, "user_id" integer);',
          "--> statement-breakpoint",
          "DO $$ BEGIN",
          ' ALTER TABLE "posts" ADD CONSTRAINT "posts_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;',
          "EXCEPTION",
          " WHEN duplicate_object THEN null;",
          "END $$;",
        ),
        "drizzle/0001_more.sql": lines(
          'ALTER TABLE "posts" DROP CONSTRAINT "posts_user_id_fk";',
          "--> statement-breakpoint",
          'ALTER TABLE "posts" ALTER COLUMN "user_id" SET NOT NULL;',
        ),
      }),
    ).toEqual({
      tables: [
        "users",
        "  id serial pk",
        "  email text uq",
        "posts",
        "  id uuid pk",
        "  user_id integer",
      ],
      problems: [],
    });
  });

  it("R5: el SQL de TypeORM y el de Knex", () => {
    const text = lines(
      'CREATE TABLE "user" ("id" SERIAL NOT NULL, "name" character varying NOT NULL, CONSTRAINT "PK_cace4a159ff9f2512dd42373760" PRIMARY KEY ("id"));',
      'CREATE TABLE "profile" ("id" SERIAL NOT NULL, "userId" integer, CONSTRAINT "REL_a24972ebd73b106250713dcddd" UNIQUE ("userId"), CONSTRAINT "PK_3dd8bfc97e4a77c70971591bdcb" PRIMARY KEY ("id"));',
      'ALTER TABLE "profile" ADD CONSTRAINT "FK_a24972ebd73b106250713dcddd9" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;',
      "create table `log` (`id` int unsigned not null auto_increment primary key, `at` datetime default CURRENT_TIMESTAMP);",
      "alter table `log` add `user_id` int;",
      "alter table `log` add constraint `log_user_id_foreign` foreign key (`user_id`) references `user` (`id`) on delete CASCADE;",
    );

    expect(sql(text)).toEqual({
      tables: [
        "user",
        "  id SERIAL pk",
        "  name character varying",
        "profile",
        "  id SERIAL pk",
        "  userId integer null uq",
        "  userId => user.id 1:1",
        "log",
        "  id int unsigned pk",
        "  at datetime null",
        "  user_id int null",
        "  user_id => user.id 1:N",
      ],
      problems: [],
    });
  });

  it("R6 R9: el guion idempotente de EF Core, con sp_rename y DROP CONSTRAINT en un EXEC", () => {
    const script = lines(
      "IF OBJECT_ID(N'[__EFMigrationsHistory]') IS NULL",
      "BEGIN",
      "    CREATE TABLE [__EFMigrationsHistory] (",
      "        [MigrationId] nvarchar(150) NOT NULL,",
      "        CONSTRAINT [PK___EFMigrationsHistory] PRIMARY KEY ([MigrationId])",
      "    );",
      "END;",
      "GO",
      "BEGIN TRANSACTION;",
      "IF NOT EXISTS (SELECT * FROM [__EFMigrationsHistory] WHERE [MigrationId] = N'1_a')",
      "BEGIN",
      "    CREATE TABLE [Blogs] (",
      "        [Id] int NOT NULL IDENTITY,",
      "        [Url] nvarchar(max) NOT NULL,",
      "        CONSTRAINT [PK_Blogs] PRIMARY KEY ([Id])",
      "    );",
      "END;",
      "GO",
      "IF NOT EXISTS (SELECT * FROM [__EFMigrationsHistory] WHERE [MigrationId] = N'2_b')",
      "BEGIN",
      "    EXEC sp_rename N'[Blogs].[Url]', N'Address', N'COLUMN';",
      "END;",
      "GO",
      "IF NOT EXISTS (SELECT * FROM [__EFMigrationsHistory] WHERE [MigrationId] = N'3_c')",
      "BEGIN",
      "    INSERT INTO [__EFMigrationsHistory] ([MigrationId]) VALUES (N'3_c');",
      "END;",
      "GO",
      "COMMIT;",
    );

    expect(sql(script)).toEqual({
      tables: [
        "__EFMigrationsHistory",
        "  MigrationId nvarchar(150) pk",
        "Blogs",
        "  Id int pk",
        "  Address nvarchar(max)",
      ],
      problems: [],
    });
  });

  it("R7 R12: Supabase, con `auth.users`, que no está en las migraciones", () => {
    expect(
      project({
        "supabase/migrations/20240101000000_init.sql": lines(
          "create table public.profiles (",
          "  id uuid references auth.users (id) on delete cascade not null primary key,",
          "  full_name text",
          ");",
          "alter table public.profiles enable row level security;",
          'create policy "p" on public.profiles for select using (true);',
          "create function public.f() returns trigger language plpgsql security definer set search_path = '' as $$",
          "begin",
          "  create table ghost (a int);",
          "  return new;",
          "end;",
          "$$;",
        ),
      }),
    ).toEqual({
      tables: ["profiles", "  id uuid pk", "  full_name text null"],
      problems: [
        "supabase/migrations/20240101000000_init.sql:2 clave ajena a una tabla que no aparece [auth.users]",
      ],
    });
  });

  it("R5 R12: INHERITS, LIKE y PARTITION OF se avisan", () => {
    expect(
      sql(
        lines(
          "CREATE TABLE a (id int);",
          "CREATE TABLE b (x int) INHERITS (a);",
          "CREATE TABLE c (LIKE a INCLUDING ALL, y int);",
          "CREATE TABLE d LIKE a;",
          "CREATE TABLE e PARTITION OF a FOR VALUES IN (1);",
        ),
      ).problems,
    ).toEqual([
      "db/schema.sql:2 tabla copiada de otra consulta o tabla [b]",
      "db/schema.sql:3 tabla copiada de otra consulta o tabla [c]",
      "db/schema.sql:4 tabla copiada de otra consulta o tabla [d]",
      "db/schema.sql:5 tabla copiada de otra consulta o tabla [e]",
    ]);
  });
});

describe("secuencias de migraciones", () => {
  it("R6 R7 R8: renombrar tabla y columna apuntadas, borrar y volver a crear", () => {
    expect(
      project({
        "db/migrations/1_a.up.sql": lines(
          "CREATE TABLE users (id int PRIMARY KEY);",
          "CREATE TABLE posts (id int PRIMARY KEY, author int REFERENCES users (id));",
          "CREATE TABLE tags (id int);",
        ),
        "db/migrations/1_a.down.sql": "DROP TABLE users; DROP TABLE posts;",
        "db/migrations/2_b.up.sql": lines(
          "ALTER TABLE users RENAME TO accounts;",
          "ALTER TABLE accounts RENAME COLUMN id TO account_id;",
          "DROP TABLE tags;",
        ),
        "db/migrations/10_c.up.sql": lines(
          "CREATE TABLE tags (name text PRIMARY KEY);",
          "ALTER TABLE posts ADD tag text REFERENCES tags;",
        ),
      }),
    ).toEqual({
      tables: [
        "accounts",
        "  account_id int pk",
        "posts",
        "  id int pk",
        "  author int null",
        "  tag text null",
        "  author => accounts.account_id 1:N",
        "  tag => tags.name 1:N",
        "tags",
        "  name text pk",
      ],
      problems: [],
    });
  });

  it("R6: rehacer una tabla como en SQLite no pierde las claves que la apuntan", () => {
    expect(
      sql(
        lines(
          "CREATE TABLE u (id int PRIMARY KEY);",
          "CREATE TABLE p (u int REFERENCES u (id));",
          "PRAGMA foreign_keys=off;",
          "CREATE TABLE u_new (id integer PRIMARY KEY, name text);",
          "INSERT INTO u_new SELECT id, '' FROM u;",
          "DROP TABLE u;",
          "ALTER TABLE u_new RENAME TO u;",
        ),
      ),
    ).toEqual({
      tables: ["p", "  u int null", "  u => u.id 1:N", "u", "  id integer pk", "  name text null"],
      problems: [],
    });
  });

  it("R6: `DROP COLUMN … CASCADE` de la columna apuntada quita también la clave ajena", () => {
    const { tables } = sql(
      lines(
        "CREATE TABLE u (id int PRIMARY KEY, code text UNIQUE);",
        "CREATE TABLE p (u_code text REFERENCES u (code));",
        "ALTER TABLE u DROP COLUMN code CASCADE;",
      ),
    );

    expect(tables).toEqual(["u", "  id int pk", "p", "  u_code text null"]);
  });

  it("R6: `DROP CONSTRAINT … CASCADE` de la clave primaria quita las ajenas que la usan", () => {
    const { tables } = sql(
      lines(
        "CREATE TABLE u (id int CONSTRAINT u_pkey PRIMARY KEY);",
        "CREATE TABLE p (u int CONSTRAINT p_fk REFERENCES u);",
        "ALTER TABLE u DROP CONSTRAINT u_pkey CASCADE;",
      ),
    );

    expect(tables).toEqual(["u", "  id int", "p", "  u int null"]);
  });

  it("R7: Flyway aplica V1 antes que V1_1", () => {
    expect(
      project({
        "db/migration/V1__init.sql": "CREATE TABLE a (id int);",
        "db/migration/V1_1__more.sql": "ALTER TABLE a ADD x int;",
        "db/migration/V2__end.sql": "ALTER TABLE a ADD y int;",
      }),
    ).toEqual({ tables: ["a", "  id int null", "  x int null", "  y int null"], problems: [] });
  });

  it.each([
    ["dbmate", "-- migrate:up", "-- migrate:down"],
    ["goose", "-- +goose Up", "-- +goose Down"],
    ["sql-migrate", "-- +migrate Up", "-- +migrate Down"],
  ])("R7 R12: con %s, la parte que deshace no borra las tablas en silencio", (_, up, down) => {
    const { tables, problems } = project({
      "db/migrations/1_init.sql": lines(
        up,
        "CREATE TABLE users (id int PRIMARY KEY);",
        down,
        "DROP TABLE users;",
      ),
    });

    expect({ tables, silent: problems.length === 0 }).toEqual({
      tables: ["users", "  id int pk"],
      silent: true,
    });
  });

  it("R10: las migraciones de un `.prisma` no se leen, las de otra carpeta sí", () => {
    const { tables } = project({
      "api/prisma/schema.prisma": "model A { \n id Int @id\n}",
      "api/prisma/migrations/1/migration.sql": "CREATE TABLE A (id int);",
      "other/migrations/1.sql": "CREATE TABLE b (id int);",
    });

    expect(tables).toEqual(["A", "  id Int pk", "b", "  id int null"]);
  });
});

describe("nada falta sin aviso (R12)", () => {
  it.each(["comment", "owner", "engine", "charset", "lock", "force", "cluster", "import"])(
    "R6 R12: en `ALTER TABLE … ADD a, b` la columna `%s` no se pierde",
    (name) => {
      // SQL Server: tras la coma no se repite `ADD`.
      const { tables, problems } = sql(
        `CREATE TABLE t (id int);\nALTER TABLE t ADD title int, ${name} int;`,
      );

      expect({ tables, problems }).toEqual({
        tables: ["t", "  id int null", "  title int null", `  ${name} int null`],
        problems: [],
      });
    },
  );

  it("R6 R12: en `DROP COLUMN a, owner` la segunda también se quita", () => {
    expect(
      sql(
        "CREATE TABLE t (id int, title int, owner int);\nALTER TABLE t DROP COLUMN title, owner;",
      ),
    ).toEqual({ tables: ["t", "  id int null"], problems: [] });
  });

  it.each([
    ["key enum('a','b')", "  key enum null"],
    ["index enum('a','b')", "  index enum null"],
    ["period set('a','b')", "  period set null"],
    ["key geometry(Point, 4326)", "  key geometry(Point,4326) null"],
  ])("R5 R12: la columna `%s` no se toma por un índice", (column, line) => {
    expect(sql(`CREATE TABLE t (id int, ${column});`)).toEqual({
      tables: ["t", "  id int null", line],
      problems: [],
    });
  });

  it("R5: un nombre entre corchetes que empieza por cifra", () => {
    expect(sql("CREATE TABLE [t] ([id] int, [2faEnabled] bit);")).toEqual({
      tables: ["t", "  id int null", "  2faEnabled bit null"],
      problems: [],
    });
  });

  it("R6 R12: `ALTER IGNORE TABLE` de MySQL se aplica o se dice", () => {
    const { tables, problems } = sql("CREATE TABLE t (id int);\nALTER IGNORE TABLE t ADD x int;");

    expect(tables.includes("  x int null") || problems.length > 0).toBe(true);
  });

  // Juez sin código del motor: las columnas escritas, más las añadidas, menos las quitadas.
  const NAMES = ["a", "b", "c", "d", "e", "f", "g", "h"];
  const TYPES = [
    "int",
    "varchar(10)",
    "numeric(10,2)",
    "double precision",
    "timestamp with time zone",
  ];
  const RULES = [
    ["", false, false],
    [" NOT NULL", true, false],
    [" NULL", false, false],
    [" UNIQUE", false, true],
    [" DEFAULT now()", false, false],
    [" DEFAULT 'x,);--' NOT NULL", true, false],
    [" CHECK ((a > 0) AND (b IN (1,2)))", false, false],
    [" DEFAULT (1+(2*3)) UNIQUE NOT NULL", true, true],
  ] as const;
  const QUOTES = [
    ["", ""],
    ['"', '"'],
    ["`", "`"],
    ["[", "]"],
  ] as const;
  const column = fc.record({
    name: fc.constantFrom(...NAMES),
    type: fc.constantFrom(...TYPES),
    rule: fc.constantFrom(...RULES),
    quote: fc.constantFrom(...QUOTES),
  });
  const table = fc.uniqueArray(column, { minLength: 1, selector: (c) => c.name });

  it("R5 R9: tablas al azar salen como se escribieron, con BOM, CRLF y sin el último `;`", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(table, { minLength: 1, maxLength: 5 }),
        fc.boolean(),
        fc.boolean(),
        fc.boolean(),
        async (tables, bom, crlf, semicolon) => {
          const body = tables
            .map((columns, i) => {
              const inside = columns
                .map(
                  ({ name, type, rule, quote }) =>
                    `  ${quote[0]}${name}${quote[1]} ${type}${rule[0]}`,
                )
                .join(",\n");
              return `CREATE TABLE t${i} (\n${inside}\n)`;
            })
            .join(";\n-- c; (\n");
          let text = body + (semicolon ? ";" : "");
          if (crlf) text = text.replaceAll("\n", "\r\n");
          if (bom) text = `﻿${text}`;

          expect(sql(text)).toEqual({
            tables: tables.flatMap((columns, i) => [
              `t${i}`,
              ...columns.map(({ name, type, rule }) =>
                [" ", name, type, ...(rule[1] ? [] : ["null"]), ...(rule[2] ? ["uq"] : [])].join(
                  " ",
                ),
              ),
            ]),
            problems: [],
          });
        },
      ),
      { numRuns: 300 },
    );
  });

  const operation = fc.record({
    kind: fc.constantFrom("create", "drop", "rename", "add", "dropColumn", "renameColumn", "link"),
    a: fc.nat(5),
    b: fc.nat(5),
    c: fc.nat(5),
  });

  it("R6 R7 R8: secuencias al azar de migraciones coinciden con un modelo de referencia", async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(operation, { maxLength: 40 }), async (operations) => {
        type Model = {
          name: string;
          columns: { name: string }[];
          links: [{ name: string }, Model, { name: string }][];
        };
        let tables: Model[] = [];
        const statements: string[] = [];
        let fresh = 0;
        for (const { kind, a, b, c } of operations) {
          const t = tables[a % Math.max(1, tables.length)];
          const u = tables[b % Math.max(1, tables.length)];
          if (kind === "create") {
            const next: Model = { name: `t${fresh++}`, columns: [{ name: "id" }], links: [] };
            tables.push(next);
            statements.push(`CREATE TABLE ${next.name} (id int)`);
            continue;
          }
          if (!t || !u) continue;
          const col = t.columns[c % Math.max(1, t.columns.length)];
          if (kind === "drop") {
            tables = tables.filter((other) => other !== t);
            for (const other of tables) other.links = other.links.filter(([, to]) => to !== t);
            statements.push(`DROP TABLE ${t.name} CASCADE`);
          } else if (kind === "rename") {
            const name = `t${fresh++}`;
            statements.push(`ALTER TABLE ${t.name} RENAME TO ${name}`);
            t.name = name;
          } else if (kind === "add") {
            const name = `c${fresh++}`;
            t.columns.push({ name });
            statements.push(`ALTER TABLE ${t.name} ADD COLUMN ${name} int`);
          } else if (!col) continue;
          else if (kind === "renameColumn") {
            const name = `c${fresh++}`;
            statements.push(`ALTER TABLE ${t.name} RENAME COLUMN ${col.name} TO ${name}`);
            col.name = name;
          } else if (kind === "dropColumn") {
            // Las columnas a las que apunta otra no se quitan: es el caso de `CASCADE`, aparte.
            if (tables.some((other) => other.links.some(([, , to]) => to === col))) continue;
            t.columns = t.columns.filter((other) => other !== col);
            t.links = t.links.filter(([from]) => from !== col);
            statements.push(`ALTER TABLE ${t.name} DROP COLUMN ${col.name}`);
          } else if (kind === "link") {
            const target = u.columns[b % Math.max(1, u.columns.length)];
            if (!target || t.links.some(([from]) => from === col)) continue;
            t.links.push([col, u, target]);
            statements.push(
              `ALTER TABLE ${t.name} ADD FOREIGN KEY (${col.name}) REFERENCES ${u.name} (${target.name})`,
            );
          }
        }
        const files = Object.fromEntries(
          statements.map((statement, i) => [`db/migrations/${i + 1}_m.sql`, `${statement};`]),
        );
        const { entities, diagnostics } = read(files);
        const seen = entities.map((entity) => ({
          name: entity.name,
          columns: entity.fields.map(({ name }) => name),
          links: entity.relations.map((r) => `${r.fromFields}>${r.toEntity}.${r.toFields}`).sort(),
        }));
        const wanted = tables.map((t) => ({
          name: t.name,
          columns: t.columns.map(({ name }) => name),
          links: t.links
            .map(([from, to, target]) => `${from.name}>${to.name}.${target.name}`)
            .sort(),
        }));
        const byName = (x: { name: string }, y: { name: string }) => x.name.localeCompare(y.name);

        expect(diagnostics).toEqual([]);
        expect(seen.sort(byName)).toEqual(wanted.sort(byName));
      }),
      { numRuns: 500 },
    );
  });
});

describe("Prisma", () => {
  it("R1 R2 R3 R4: consigo mismo, varias entre dos, N:M con nombre, @@id, Unsupported, view y type", () => {
    const schema = lines(
      "/// Comentario de documentación con { llaves } y model X {",
      "model User {",
      "  id        Int      @id @default(autoincrement())",
      '  authored  Post[]   @relation("author")',
      '  reviewed  Post[]   @relation("reviewer")',
      '  following User[]   @relation("follows")',
      '  followers User[]   @relation("follows")',
      '  mentor    User?    @relation("mentor", fields: [mentorId], references: [id], onDelete: SetNull)',
      '  mentees   User[]   @relation("mentor")',
      "  mentorId  Int?",
      '  spouse    User?    @relation("spouse", fields: [spouseId], references: [id])',
      '  spouseOf  User?    @relation("spouse")',
      "  spouseId  Int?     @unique",
      '  where     Unsupported("geometry(Point, 4326)")?',
      "  role      Role     @default(USER)",
      "  address   Address?",
      "  stats     Stats?",
      "  @@index([mentorId])",
      '  @@map("users")',
      "}",
      "model Post {",
      "  authorId   Int",
      "  reviewerId Int?",
      "  slug       String  @db.VarChar(20)",
      "  author     User    @relation(",
      '    "author",',
      "    fields: [authorId],",
      "    references: [id]",
      "  )",
      '  reviewer   User?   @relation(name: "reviewer", fields: [reviewerId], references: [id])',
      "  @@id([authorId, slug(length: 10)])",
      "}",
      "enum Role {",
      '  USER @map("u")',
      "  ADMIN",
      "}",
      "type Address {",
      "  street String",
      "}",
      "view Stats {",
      "  userId Int @unique",
      "}",
    );

    expect(prisma(schema.replaceAll("\n", "\r\n"))).toEqual({
      tables: [
        "User",
        "  id Int pk",
        "  mentorId Int null",
        "  spouseId Int null uq",
        "  where Unsupported null",
        "  role Role",
        "  address Address null",
        "   => User. N:M",
        "  mentorId => User.id 1:N",
        "  spouseId => User.id 1:1",
        "Post",
        "  authorId Int pk",
        "  reviewerId Int null",
        "  slug String pk",
        "  authorId => User.id 1:N",
        "  reviewerId => User.id 1:N",
      ],
      problems: [],
    });
  });

  it("R4: varios archivos de una carpeta son un esquema", () => {
    expect(
      project({
        "prisma/schema/a.prisma": "model A {\n id Int @id\n bs B[]\n}\n",
        "prisma/schema/b.prisma":
          "model B {\n id Int @id\n a A @relation(fields: [aId], references: [id])\n aId Int\n}\n",
      }),
    ).toEqual({
      tables: ["A", "  id Int pk", "B", "  id Int pk", "  aId Int", "  aId => A.id 1:N"],
      problems: [],
    });
  });
});

describe("valores (R13)", () => {
  const S = "Zq9Sentinel";
  const statements = [
    `CREATE TABLE a (id int PRIMARY KEY, x text DEFAULT '${S}', y text DEFAULT "${S}" NOT NULL)`,
    `CREATE TABLE b (x text DEFAULT ('${S}' || lower('${S}')) CHECK (x <> '${S}' AND x IN ('${S}',')')))`,
    `CREATE TABLE c (x enum('${S}','b') DEFAULT '${S}', y set("${S}"), z varchar(10) COMMENT '${S}')`,
    `CREATE TABLE d (x text DEFAULT E'\\'${S}', y text DEFAULT $$${S}$$, z text DEFAULT $t$${S}$t$, w text[] DEFAULT ARRAY['${S}']::text[])`,
    `CREATE TABLE e (x int DEFAULT CAST('${S}' AS int), y text DEFAULT N'${S}', z date DEFAULT CURRENT_DATE + INTERVAL '${S}', CHECK (z > '${S}'), CONSTRAINT k CHECK (z <> "${S}"))`,
    `CREATE TABLE f (x text GENERATED ALWAYS AS ('${S}') STORED, y AS ('${S}'), ${"`z`"} int ${"DEFAULT"} b'${S}') COMMENT='${S}' WITH (x='${S}')`,
    `ALTER TABLE a ALTER COLUMN x SET DEFAULT '${S}'`,
    `ALTER TABLE a ADD CONSTRAINT df DEFAULT '${S}' FOR x`,
    `ALTER TABLE a ALTER COLUMN x TYPE int USING '${S}'::int`,
    `ALTER TABLE a ADD w text DEFAULT '${S}', ADD CHECK (w = '${S}')`,
    `CREATE UNIQUE INDEX i ON a (x) WHERE x = '${S}'`,
    `INSERT INTO a VALUES (1, '${S}', "${S}")`,
    `UPDATE a SET x = '${S}'`,
    `ALTER TYPE t ADD VALUE '${S}'`,
    `CREATE TYPE t2 AS ENUM ('${S}')`,
    `COMMENT ON COLUMN a.x IS '${S}'`,
    `COPY a (x) FROM stdin;\n${S}\n\\.\nSELECT 1`,
  ];

  it("R13: ni en el modelo, ni en los avisos, ni en el diagrama de SQL", async () => {
    const { model } = await analyze({
      "a.ts": "export const a = 1;\n",
      "db/s.sql": `${statements.join(";\n")};`,
    });
    const graph = buildDiagram(model, {
      kind: "entities",
      folder: null,
      tests: false,
      groups: new Map(),
    });

    expect(model.entities.map(({ name }) => name)).toEqual(["a", "b", "c", "d", "e", "f"]);
    expect(JSON.stringify([model.entities, model.diagnostics, graph])).not.toContain(S);
  });

  it("R13: ni los de Prisma, con bloques rotos y url", async () => {
    const schema = lines(
      "datasource db {",
      `  url = "postgres://u:${S}@h/db"`,
      `  directUrl = env("${S}")`,
      "}",
      "generator g {",
      `  output = "${S}"`,
      "}",
      "model A {",
      `  id Int @id @default(${S.length})`,
      `  x String @default("${S}") @map("${S}")`,
      `  y String @default(dbgenerated("'${S}'"))`,
      `  z Unsupported("${S}")`,
      `  w String @default("${S}`,
      `  "${S}"`,
      `  @@map("${S}")`,
      "}",
      `enum E {`,
      `  V @map("${S}")`,
      "}",
      `"${S}"`,
      "datasource broken {",
      `  url = "postgres://u:${S}@h/db"`,
    );
    const { model } = await analyze({
      "a.ts": "export const a = 1;\n",
      "prisma/schema.prisma": schema,
    });

    expect(model.entities.map(({ name }) => name)).toEqual(["A"]);
    expect(model.diagnostics.length).toBeGreaterThan(0);
    expect(JSON.stringify([model.entities, model.diagnostics])).not.toContain(S);
  });
});

describe("diagrama (R11 R14)", () => {
  const draw = async (
    files: Record<string, string>,
    groups = new Map<string, "open" | "closed">(),
  ) => {
    const { model } = await analyze({ "a.ts": "export const a = 1;\n", ...files });
    return {
      model,
      graph: buildDiagram(model, { kind: "entities", folder: null, tests: false, groups }),
    };
  };
  const SCHEMA = lines(
    "CREATE TABLE users (id int PRIMARY KEY);",
    "CREATE TABLE posts (a int REFERENCES users, b int REFERENCES users);",
  );

  it("R11 R14: tablas iguales en tres esquemas, también con un grupo cerrado", async () => {
    const files = { "x/s.sql": SCHEMA, "y/s.sql": SCHEMA, "z/s.sql": SCHEMA };
    const open = (await draw(files)).graph;

    expect(open.edges.map(({ from, to, label }) => `${from} ${to} ${label}`)).toEqual(
      ["x", "y", "z"].flatMap((f) => [
        `e:${f}/s.sql#posts e:${f}/s.sql#users a`,
        `e:${f}/s.sql#posts e:${f}/s.sql#users b`,
      ]),
    );
    const closed = (await draw(files, new Map([["g:x", "closed"]]))).graph;
    expect(closed.nodes).toHaveLength(5);
    expect(closed.edges).toHaveLength(4);
    expect(closed.omitted).toEqual({ nodes: 2, edges: 2 });
    for (const { from, to } of closed.edges) {
      expect(from.slice(0, 4)).toBe(to.slice(0, 4));
    }
  });

  it("R14: con `__proto__`, `order` y nombres en Unicode", async () => {
    const { model, graph } = await draw({
      "s.sql": lines(
        "CREATE TABLE __proto__ (constructor int PRIMARY KEY);",
        'CREATE TABLE "order" (toString int REFERENCES __proto__);',
        'CREATE TABLE "año 📅" (hasOwnProperty int REFERENCES "order" (toString));',
        "CREATE TABLE constructor (x);",
      ),
    });

    expect(graph.nodes.map(({ label }) => label).sort()).toEqual([
      "__proto__",
      "año 📅",
      "constructor",
      "order",
    ]);
    expect(graph.edges).toHaveLength(2);
    expect(model.diagnostics).toEqual([]);
    const stored = await analyze({
      "a.ts": "export const a = 1;\n",
      "s.sql": "CREATE TABLE constructor (x);",
    });
    expect(readStoredProject(JSON.parse(JSON.stringify(stored)))).toEqual({
      ok: true,
      project: stored,
    });
  });
});

describe("topes (R16)", () => {
  const tables = (n: number) =>
    Array.from({ length: n }, (_, i) => `CREATE TABLE t${i} (id int);`).join("\n");
  const columns = (n: number) => Array.from({ length: n }, (_, i) => `c${i} int`).join(",");

  it.each([
    [1999, 1999, []],
    [2000, 2000, []],
    [2001, 2000, ["s.sql:- limit entities"]],
  ])("R16: %i tablas", (n, out, problems) => {
    const found = read({ "s.sql": tables(n) });

    expect(found.entities).toHaveLength(out);
    expect(describeDiagnostics(found.diagnostics)).toEqual(problems);
  });

  it.each([
    [500, 500, []],
    [501, 500, ["s.sql:- limit entity-fields"]],
  ])("R16: %i columnas", (n, out, problems) => {
    const found = read({ "s.sql": `CREATE TABLE t (${columns(n)});` });

    expect(found.entities[0]?.fields).toHaveLength(out);
    expect(describeDiagnostics(found.diagnostics)).toEqual(problems);
  });

  it("R16: el tope de 2.000 es de todo el proyecto, con Prisma y SQL", () => {
    const models = Array.from({ length: 1500 }, (_, i) => `model m${i} {\n id Int @id\n}`).join(
      "\n",
    );
    const found = read({ "p/s.prisma": models, "s/s.sql": tables(600) });

    expect(found.entities).toHaveLength(2000);
    expect(describeDiagnostics(found.diagnostics)).toEqual(["s/s.sql:- limit entities"]);
  });
});

describe("hostil (R15)", () => {
  const fill = (start: string, piece: (i: number) => string): string => {
    const parts = [start];
    for (let i = 0, size = start.length; size < MB; i += 1) {
      const part = piece(i);
      parts.push(part);
      size += part.length;
    }
    return parts.join("").slice(0, MB);
  };
  const wide = Array.from({ length: 500 }, (_, i) => `c${i}`);
  const WIDE = `CREATE TABLE w (${wide.map((c) => `${c} int`).join(",")}, PRIMARY KEY (${wide.join(",")}));\n`;
  const all = wide.join(",");

  const CASES: [string, string, string][] = [
    [
      "claves únicas de 500 columnas",
      "s.sql",
      fill(WIDE, () => `ALTER TABLE w ADD UNIQUE (${all});\n`),
    ],
    [
      "claves ajenas de 500 columnas",
      "s.sql",
      fill(WIDE, () => `ALTER TABLE w ADD FOREIGN KEY (${all}) REFERENCES w;\n`),
    ],
    [
      "índices y borrados",
      "s.sql",
      fill(WIDE, (i) => `CREATE UNIQUE INDEX i${i} ON w (c0); DROP INDEX i${i};\n`),
    ],
    [
      "restricciones con nombre y borrados",
      "s.sql",
      fill(WIDE, (i) => `ALTER TABLE w ADD CONSTRAINT k${i} UNIQUE (c1), DROP CONSTRAINT k${i};\n`),
    ],
    ["DROP TABLE con miles de nombres", "s.sql", fill("DROP TABLE a", () => ",a")],
    [
      "DO con miles de sentencias",
      "s.sql",
      fill("DO $$ BEGIN ", () => "IF x THEN ALTER TABLE a ADD y int; "),
    ],
    ["sp_rename enormes", "s.sql", fill("", () => `EXEC sp_rename '${"a.".repeat(600)}', 'b';\n`)],
    ["corchetes con `]]` seguidos", "s.sql", fill("CREATE TABLE ", () => "[a]]")],
    [
      "un DEFAULT con `::` sin fin",
      "s.sql",
      fill("CREATE TABLE a (x int DEFAULT 1", () => "::a[1]"),
    ],
    ["solo retornos de carro y BOM", "s.sql", fill("﻿", () => "\r")],
    ["solo saltos y GO", "s.sql", fill("", () => "GO\n")],
    ["DELIMITER repetido", "s.sql", fill("", (i) => (i % 2 ? "DELIMITER $$\n" : "DELIMITER ;\n"))],
    [
      "relaciones al mismo modelo",
      "s.prisma",
      fill(
        "model A {\n id Int @id\n",
        (i) => ` r${i} A @relation(fields: [id], references: [id])\n`,
      ),
    ],
    ["listas al mismo modelo", "s.prisma", fill("model A {\n id Int @id\n", (i) => ` r${i} A[]\n`)],
    [
      "una relación con miles de campos",
      "s.prisma",
      fill("model A {\n id Int @id\n a A @relation(fields: [id", () => ",id"),
    ],
    [
      "miles de @@unique",
      "s.prisma",
      fill("model A {\n id Int @id\n", () => " @@unique([id, id])\n"),
    ],
    ["atributos con puntos", "s.prisma", fill("model A {\n id Int @id", () => ".a")],
    ["paréntesis en un campo", "s.prisma", fill("model A {\n id Int @default", () => "(")],
    ["llaves sin cerrar", "s.prisma", fill("", () => "model A {\n")],
    ["el mismo modelo", "s.prisma", fill("", () => "model A {\n}\n")],
    [
      "modelos con relaciones rotas",
      "s.prisma",
      fill("", (i) => `model M${i} {\n a Nope\n b M0\n}\n`),
    ],
    ["comillas y barras", "s.prisma", fill('model A {\n x String @default("', () => "\\")],
  ];

  it.each(CASES)("R15: %s, en un segundo y sin lanzar", (_, path, text) => {
    const before = performance.now();
    const { entities } = read({ [path]: text });
    const took = performance.now() - before;

    expect(entities.length).toBeLessThanOrEqual(2000);
    expect(took).toBeLessThan(ONE_SECOND);
  });

  const PIECES = [
    "CREATE ",
    "TABLE ",
    "ALTER ",
    "DROP ",
    "RENAME ",
    "ADD ",
    "COLUMN ",
    "CONSTRAINT ",
    "PRIMARY ",
    "KEY ",
    "FOREIGN ",
    "REFERENCES ",
    "UNIQUE ",
    "INDEX ",
    "ON ",
    "TO ",
    "DO ",
    "$$",
    "EXEC sp_rename ",
    "DEFAULT ",
    "CHECK ",
    "model ",
    "enum ",
    "@relation",
    "@id",
    "@@id",
    "a",
    "b ",
    "int ",
    "(",
    ")",
    "[",
    "]",
    "{",
    "}",
    ",",
    ";",
    ".",
    "'",
    '"',
    "`",
    "--",
    "/*",
    "*/",
    "\n",
    "\r\n",
    "GO\n",
    "DELIMITER //\n",
    "//",
    "?",
    ":",
    " ",
    "﻿",
    "ñ📅",
  ];
  const noise = fc.array(fc.constantFrom(...PIECES), { maxLength: 80 }).map((p) => p.join(""));

  it("R15: con piezas al azar no lanza, el resultado se guarda y los topes se cumplen", async () => {
    await fc.assert(
      fc.asyncProperty(noise, noise, async (a, b) => {
        const { entities, diagnostics } = read({ "a/s.sql": a, "b/s.prisma": b });
        for (const { fields } of entities) expect(fields.length).toBeLessThanOrEqual(500);
        expect(diagnostics.length).toBeLessThanOrEqual(60);
      }),
      { numRuns: 3000 },
    );
  });
});

describe("lo demás no cambia", () => {
  it("con esquemas, los hechos, los símbolos y los otros diagramas son los mismos", async () => {
    const code = {
      "package.json": '{"name":"x","scripts":{"dev":"node a.js"}}',
      "src/a.ts": "import { b } from './b';\nexport class A extends b {}\n",
      "src/b.ts": "export class b {}\n",
    };
    // El mismo proyecto con un `.txt` donde va el `.sql`: así las carpetas son las mismas.
    const plain = (await analyze({ ...code, "db/s.sql.txt": "nada" })).model;
    const extra = (
      await analyze({ ...code, "db/s.sql": "CREATE TABLE a (id int); ALTER TABLE nope ADD x int;" })
    ).model;

    const unsourced = (facts: typeof plain.facts) =>
      JSON.stringify(facts, (key, value) => (key === "sources" ? undefined : value)).replaceAll(
        "s.sql.txt",
        "s.sql",
      );
    expect(unsourced(extra.facts)).toEqual(unsourced(plain.facts));
    expect(extra.symbols).toEqual(plain.symbols);
    expect(extra.relations).toEqual(plain.relations);
    const scope = { folder: null, tests: false, groups: new Map() };
    for (const request of [
      { ...scope, kind: "dependencies", external: false },
      { ...scope, kind: "classes", related: false },
    ] as const) {
      const before = buildDiagram(plain, request);
      expect(before.nodes.length).toBeGreaterThan(0);
      expect(buildDiagram(extra, request)).toEqual(before);
      expect(before.edges.every(({ label }) => label === null)).toBe(true);
    }
  });
});

describe("añadidos tras cambiar la especificación y de las sondas", () => {
  it("R14: un archivo de esquema que se llama como una prueba no esconde sus tablas", async () => {
    const { model } = await analyze({
      "a.ts": "export const a = 1;\n",
      "db/shop.test.sql": "CREATE TABLE a (id int);",
      "db2/test_shop.sql": "CREATE TABLE b (id int);",
    });
    const graph = buildDiagram(model, {
      kind: "entities",
      folder: null,
      tests: false,
      groups: new Map(),
    });

    expect(graph.nodes.map(({ label }) => label)).toEqual(["a", "b"]);
  });

  it("R9: una comilla invertida en un comentario no cambia cómo se leen las cadenas", () => {
    expect(
      sql(
        "-- se carga con `psql`\nCREATE TABLE a (p text DEFAULT 'C:\\');\nCREATE TABLE b (id int);",
      ),
    ).toEqual({ tables: ["a", "  p text null", "b", "  id int null"], problems: [] });
  });
});
