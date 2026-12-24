# taller

API para la agenda, las piezas y las facturas de un taller de bicicletas

## Requisitos

**Versiones**

- Node.js `>=24`

## Instalación

> **Pendiente:** No se sabe cómo se instala el proyecto. Se ha mirado en `package.json`.

## Variables de entorno

| Variable | Archivo de ejemplo |
| --- | --- |
| `PORT` | `.env.example` |
| `DATABASE_URL` | `.env.example` |
| `DB_PASSWORD` | `.env.example` |

## Uso

| Script | Qué ejecuta |
| --- | --- |
| `dev` | `tsx watch src/server.ts` |
| `start` | `tsx src/server.ts` |
| `test` | `node --import tsx --test "src/**/*.test.ts"` |
| `typecheck` | `tsc` |
| `db:migrate` | `prisma migrate dev` |

## Licencia

Licencia `MIT`. El texto completo está en [`LICENSE`](LICENSE).
