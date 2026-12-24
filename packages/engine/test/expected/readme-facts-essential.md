# reservas

Reservas de salas: web en Node, API en Python y avisos en .NET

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

## Licencia

Licencia `AGPL-3.0-only`. El texto completo está en [`LICENSE`](LICENSE).
