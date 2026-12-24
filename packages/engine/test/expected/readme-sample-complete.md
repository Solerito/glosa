# taller

API para la agenda, las piezas y las facturas de un taller de bicicletas

## Tecnologías

**Lenguajes**

- TypeScript `^5.9.0`

**Frameworks**

- Express `^5.1.0`

**Herramientas**

- Prisma `^6.16.0`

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

## Docker

```sh
docker compose up
```

| Servicio | Archivo |
| --- | --- |
| `db` | `docker-compose.yml` |

## Endpoints

| Método | Ruta | Archivo |
| --- | --- | --- |
| GET | `/health` | `src/app.ts` |
| GET | `/api/appointments` | `src/routes/appointments.ts` |
| POST | `/api/appointments` | `src/routes/appointments.ts` |
| POST | `/api/appointments/:id/complete` | `src/routes/appointments.ts` |
| DELETE | `/api/appointments/:id` | `src/routes/appointments.ts` |
| GET | `/api/bikes` | `src/routes/bikes.ts` |
| GET | `/api/bikes/:serialNumber` | `src/routes/bikes.ts` |
| POST | `/api/bikes` | `src/routes/bikes.ts` |
| GET | `/api/invoices/:id` | `src/routes/invoices.ts` |
| GET | `/api/parts` | `src/routes/parts.ts` |
| GET | `/api/parts/reorder` | `src/routes/parts.ts` |

## Estructura

- `prisma`: 1 archivo
- `src`: 15 archivos

## Licencia

Licencia `MIT`. El texto completo está en [`LICENSE`](LICENSE).
