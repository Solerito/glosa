# taller

API para la agenda, las piezas y las facturas de un taller de bicicletas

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

## Licencia

Licencia `MIT`. El texto completo está en [`LICENSE`](LICENSE).
