# taller

API para la agenda, las piezas y las facturas de un taller de bicicletas

## Demo

> **Pendiente:** Falta el enlace a una demo o una captura. Esto no sale del código: hay que escribirlo a mano.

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

## Decisiones técnicas

> **Pendiente:** Falta contar qué se decidió y por qué. Esto no sale del código: hay que escribirlo a mano.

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

## Uso

| Script | Qué ejecuta |
| --- | --- |
| `dev` | `tsx watch src/server.ts` |
| `start` | `tsx src/server.ts` |
| `test` | `node --import tsx --test "src/**/*.test.ts"` |
| `typecheck` | `tsc` |
| `db:migrate` | `prisma migrate dev` |

## Estructura

- `prisma`: 1 archivo
- `services`: 10 archivos
- `services/estimates`: 5 archivos
- `services/notices`: 5 archivos
- `src`: 15 archivos

## Licencia

Licencia `MIT`. El texto completo está en [`LICENSE`](LICENSE).
