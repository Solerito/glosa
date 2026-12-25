# reservas

Reservas de salas: web en Node, API en Python y avisos en .NET

## Tecnologías

**Lenguajes**

- Python
- TypeScript `~5.9.0`
- C#

**Frameworks**

- Next.js `16.0.0`
- React `^19.0.0`
- FastAPI `>=0.118` (según `api/pyproject.toml`), `==0.118.3` (según `api/requirements.txt`)
- Entity Framework Core `10.0.0`

**Herramientas**

- Playwright `^1.55.0`
- Vitest `^4.0.0`
- Uvicorn `>=0.37` (según `api/pyproject.toml`), `==0.37.0` (según `api/requirements.txt`)
- SQLAlchemy `>=2.0`
- pytest `>=8.4`
- Ruff `>=0.13`
- Serilog `4.3.0`

> **Pendiente:** Hay versiones distintas de FastAPI y Uvicorn en archivos de la misma carpeta: hay que elegir. Se ha mirado en `api/pyproject.toml` y `api/requirements.txt`.

## Requisitos

**Versiones**

- Node.js `>=24`
- Python `>=3.12` (en `api`)
- .NET `net10.0` (en `notifier`)

**Gestor de paquetes**

- pnpm `12.30.1`
- uv (en `api`)

## Instalación

### En la raíz

```sh
pnpm install
```

### En `api`

- `pip install -r requirements.txt` (según `api/requirements.txt`)
- `uv sync` (según `api/uv.lock`)

### En `notifier`

```sh
dotnet restore
```

> **Pendiente:** Hay varios comandos de instalación en `api`: falta decir cuáles hacen falta. Se ha mirado en `api/requirements.txt` y `api/uv.lock`.

## Variables de entorno

| Variable | Archivo de ejemplo |
| --- | --- |
| `DATABASE_URL` | `.env.example` |
| `API_TOKEN` | `.env.example` |
| `PORT` | `.env.example` |
| `SIGNING_KEY` | `.env.example` |
| `SMTP_HOST` | `.env.example` |
| `DB_PASSWORD` | Sin ejemplo (la pide `compose.yaml`) |
| `LOG_LEVEL` | Sin ejemplo (la pide `compose.yaml`) |

> **Pendiente:** Hay 2 variables que no están en ningún archivo de ejemplo. Se ha mirado en `.env.example`, `.env.sample` y `.env.template`.

## Uso

| Comando | Qué ejecuta |
| --- | --- |
| `pnpm run dev` | `NEXT_PUBLIC_API=*** next dev` |
| `pnpm run build` | `next build` |
| `pnpm run test` | `vitest run` |
| `pnpm run test:e2e` | `playwright test` |

## Docker

```sh
docker compose up
```

| Servicio | Archivo |
| --- | --- |
| `db` | `compose.yaml` |
| `api` | `compose.yaml` |
| `web` | `compose.yaml` |

**Dockerfiles**

- `Dockerfile`
- `api/Dockerfile`

## Pruebas

### En la raíz

| Framework | Cómo se lanza |
| --- | --- |
| Playwright | `pnpm run test:e2e` |
| Vitest | `pnpm run test` |

### En `api`

| Framework | Cómo se lanza |
| --- | --- |
| pytest | No se sabe |

### En `notifier.Tests`

| Framework | Cómo se lanza |
| --- | --- |
| xUnit | No se sabe |

> **Pendiente:** No se sabe con qué comando se lanzan las pruebas de pytest y xUnit. Se ha mirado en `api/pyproject.toml` y `notifier.Tests/Notifier.Tests.csproj`.

## Estructura

- `api`: 4 archivos
- `notifier`: 2 archivos
- `src`: 1 archivo

## Licencia

Licencia `AGPL-3.0-only`. El texto completo está en [`LICENSE`](LICENSE).
