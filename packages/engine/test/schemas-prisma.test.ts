// R1 a R4, R12 y R13 de la 2.6. Los esquemas esperados están escritos a mano.
import { describe, expect, it } from "vitest";
import { describeDiagnostics, describeEntities, prisma, read } from "./schema-helpers";

describe("Prisma", () => {
  it("R1: campos con tipo, opcional, clave y único; los de relación no son campos", () => {
    const found = prisma(`
      // Un comentario con model Fake {
      generator client { provider = "prisma-client-js" }
      datasource db {
        provider = "postgresql"
        url      = env("DATABASE_URL")
      }
      /// Documentación
      model User {
        id     String   @id @default(cuid()) @db.Uuid
        email  String   @unique @map("email_address")
        nick   String?
        tags   String[]
        point  Unsupported("circle")?
        a      Int
        b      Int
        role   Role     @default(ADMIN)
        posts  Post[]

        @@unique([a])
        @@unique([a, b])
        @@index([email, nick])
        @@map("users")
      }
      model Post {
        a        Int
        b        Int
        author   User   @relation(fields: [authorId],
                                  references: [id], onDelete: Cascade)
        authorId String
        @@id([a, b])
      }
      enum Role {
        ADMIN
        USER @map("user")
      }
    `);

    expect(found).toEqual({
      problems: [],
      tables: [
        "User",
        "  id String pk",
        "  email String uq",
        "  nick String null",
        "  tags String[]",
        "  point Unsupported null",
        "  a Int uq",
        "  b Int",
        "  role Role",
        "Post",
        "  a Int pk",
        "  b Int pk",
        "  authorId String",
        "  authorId => User.id 1:N",
      ],
    });
  });

  it("R2: uno a uno si los campos de origen son únicos o clave", () => {
    const found = prisma(`
      model A {
        id Int @id
        x  Int
        y  Int
        b  B?
        c  C?
        d  D?
        es E[]
        @@unique([x, y])
      }
      model B {
        id  Int @id
        aId Int @unique
        a   A   @relation(fields: [aId], references: [id])
      }
      model C {
        aId Int @id
        a   A   @relation(fields: [aId], references: [id])
      }
      model D {
        x Int
        y Int
        a A @relation(fields: [x, y], references: [x, y])
        @@id([y, x])
      }
      model E {
        id Int @id
        x Int
        y Int
        a A @relation(fields: [x, y], references: [x, y])
      }
    `);

    expect(found.problems).toEqual([]);
    expect(found.tables.filter((line) => line.includes("=>"))).toEqual([
      "  aId => A.id 1:1",
      "  aId => A.id 1:1",
      "  x,y => A.x,y 1:1",
      "  x,y => A.x,y 1:N",
    ]);
  });

  it("R3: dos listas enfrentadas son muchos a muchos, una vez y emparejadas por nombre", () => {
    const found = prisma(`
      model Post {
        id     Int    @id
        tags   Tag[]  @relation("tagged")
        hidden Tag[]  @relation(name: "hidden")
      }
      model Tag {
        id     Int    @id
        secret Post[] @relation("hidden")
        posts  Post[] @relation("tagged")
      }
      model User {
        id        Int    @id
        followers User[] @relation("follows")
        following User[] @relation("follows")
        friends   User[] @relation("friends")
        friendsOf User[] @relation("friends")
      }
      model Category {
        id       Int        @id
        parentId Int?
        parent   Category?  @relation("tree", fields: [parentId], references: [id])
        children Category[] @relation("tree")
      }
    `);

    expect(found).toEqual({
      problems: [],
      tables: [
        "Post",
        "  id Int pk",
        "   => Tag. N:M",
        "   => Tag. N:M",
        "Tag",
        "  id Int pk",
        "User",
        "  id Int pk",
        "   => User. N:M",
        "   => User. N:M",
        "Category",
        "  id Int pk",
        "  parentId Int null",
        "  parentId => Category.id 1:N",
      ],
    });
  });

  it("R4: un enum no es una entidad y varios archivos de una carpeta son un esquema", () => {
    const { entities, diagnostics } = read({
      "prisma/a.prisma": "model A { id Int @id\n kind Kind\n bs B[] }",
      "prisma/b.prisma":
        "model B { id Int @id\n aId Int\n a A @relation(fields: [aId], references: [id]) }",
      "prisma/c.prisma": "enum Kind { X }",
    });

    expect(describeDiagnostics(diagnostics)).toEqual([]);
    expect(describeEntities(entities)).toEqual([
      "A",
      "  id Int pk",
      "  kind Kind",
      "B",
      "  id Int pk",
      "  aId Int",
      "  aId => A.id 1:N",
    ]);
    expect(entities.map(({ source, at }) => [source, at.path, at.span.startLine])).toEqual([
      ["prisma", "prisma/a.prisma", 1],
      ["prisma", "prisma/b.prisma", 1],
    ]);
  });

  it("R12: lo roto se dice con su línea y el resto se lee", () => {
    const found = prisma(`model A {
  id Int @id
  ???
  name
  ghost Ghost @relation(fields: [id], references: [id])
  bad   Int   @relation
  lonely B[]
model B {
  id Int @id
}
oops {
}
model B { id Int @id }
model C {
  id Int @id
`);

    expect(found.tables).toEqual([
      "A",
      "  id Int pk",
      "  bad Int",
      "B",
      "  id Int pk",
      "C",
      "  id Int pk",
    ]);
    expect(found.problems).toEqual([
      "prisma/schema.prisma:1 bloque de Prisma roto [A]",
      "prisma/schema.prisma:11 bloque de Prisma roto",
      "prisma/schema.prisma:14 bloque de Prisma roto [C]",
      "prisma/schema.prisma:3 línea de Prisma que no se entiende [A]",
      "prisma/schema.prisma:4 línea de Prisma que no se entiende [A]",
      "prisma/schema.prisma:13 tabla definida dos veces [B]",
      "prisma/schema.prisma:5 clave ajena a una tabla que no aparece [Ghost]",
      "prisma/schema.prisma:7 relación que no se puede seguir [A]",
    ]);
  });

  it("R12: dos campos en la misma línea no se leen como uno", () => {
    const found = prisma("model A {\n  id Int @id  x Int @unique\n  y Int\n}");

    expect(found.tables).toEqual(["A", "  y Int"]);
    expect(found.problems).toEqual([
      "prisma/schema.prisma:2 línea de Prisma que no se entiende [A]",
    ]);
  });

  it("R13: ni la url, ni los valores por defecto", () => {
    const { entities, diagnostics } = read({
      "schema.prisma": `
        datasource db { provider = "postgresql"  url = "postgres://CENTINELA" }
        model A {
          id Int @id
          x  String @default("CENTINELA")
          y  Unsupported("CENTINELA")
          z  String @default("{CENTINELA}") @map("CENTINELA")
          @@map("CENTINELA")
        }`,
    });

    expect(diagnostics).toEqual([]);
    expect(JSON.stringify(entities)).not.toContain("CENTINELA");
    expect(entities).toHaveLength(1);
  });
});
