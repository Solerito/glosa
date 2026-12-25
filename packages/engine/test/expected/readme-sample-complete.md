# taller

API para la agenda, las piezas y las facturas de un taller de bicicletas

## Tecnologías

**Lenguajes**

- C#
- Python
- TypeScript `^5.9.0`

**Frameworks**

- Express `^5.1.0`
- FastAPI `>=0.115`

**Herramientas**

- Prisma `^6.16.0`
- Pydantic `>=2.9`
- Uvicorn `>=0.34`

## Requisitos

**Versiones**

- Node.js `>=24`
- Python `>=3.12` (en `services/estimates`)
- .NET `net10.0` (en `services/notices`)

## Instalación

### En `services/notices`

```sh
dotnet restore
```

> **Pendiente:** No se sabe con qué gestor de paquetes se instala lo de la raíz: hay scripts, pero ningún gestor de Node allí ni por encima. Se ha mirado en `package.json`.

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
| GET | `/jobs` | `services/estimates/app/main.py` |
| POST | `/estimates` | `services/estimates/app/main.py` |
| GET | `/notices` | `services/notices/Program.cs` |
| GET | `/notices/:id` | `services/notices/Program.cs` |
| POST | `/notices` | `services/notices/Program.cs` |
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
- `services`: 10 archivos
- `services/estimates`: 5 archivos
- `services/notices`: 5 archivos
- `src`: 15 archivos

## Licencia

Licencia `MIT`. El texto completo está en [`LICENSE`](LICENSE).
