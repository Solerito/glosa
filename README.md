# Glosa

Glosa será una web que analiza un proyecto de código en el navegador y genera referencia, README, diagramas y explicaciones. El código analizado no saldrá del navegador, salvo el fragmento que se envíe a la IA para explicarlo, siempre con aviso previo.

Estado: en desarrollo. Hoy solo existe un motor vacío (`@glosa/engine`), con la configuración del monorepo y la integración continua. Todo lo demás está planeado en `PLAN.md` y su avance en `docs/tareas.md`.

## Requisitos
- Node 24 o posterior.
- pnpm 12.30.1 (lo fija `packageManager` en `package.json`).

## Instalar y probar
```
pnpm install
pnpm verify
```

`pnpm verify` ejecuta, por orden y parando en el primer fallo:
- `pnpm check`: Biome.
- `pnpm typecheck`: TypeScript en cada paquete.
- `pnpm test`: Vitest en cada paquete.

Planeado para la tarea 0.3: `pnpm build` y `pnpm e2e`, que se sumarán a `verify`.

## Estructura actual
- `packages/engine`: el motor. Solo exporta un módulo vacío y tiene pruebas de arquitectura.
- `docs/`: tareas y arquitectura.
- `.github/`: CI y Dependabot.

Planeado, aún sin crear: `apps/web` (interfaz con Next.js) y `fixtures` (proyectos de referencia).

## Licencia
MIT. Ver `LICENSE`.
