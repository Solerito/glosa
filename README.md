# Glosa

Glosa será una web que analiza un proyecto de código en el navegador y genera referencia, README, diagramas y explicaciones. El código analizado no saldrá del navegador, salvo el fragmento que se envíe a la IA para explicarlo, siempre con aviso previo.

Estado: en desarrollo. Hoy hay un motor vacío (`@glosa/engine`) y una web vacía (`@glosa/web`) con una página de inicio, una página 404 y una política de seguridad de contenido (CSP) estricta. Todo lo demás está planeado en `PLAN.md` y su avance en `docs/tareas.md`.

## Requisitos
- Node 24 o posterior.
- pnpm 12.30.1 (lo fija `packageManager` en `package.json`).

## Instalar y probar
```
pnpm install
pnpm --filter @glosa/web exec playwright install chromium webkit
pnpm verify
```

`pnpm verify` ejecuta, por orden y parando en el primer fallo:
- `pnpm check`: Biome.
- `pnpm typecheck`: TypeScript en cada paquete.
- `pnpm test`: Vitest en cada paquete.
- `pnpm build`: compila la web.
- `pnpm e2e`: pruebas de extremo a extremo con Playwright (Chromium, WebKit y móvil) sobre la web ya compilada, en el puerto 3100. Si se lanza suelto, hace falta un `pnpm build` previo.

## Arrancar la web
- Desarrollo: `pnpm --filter @glosa/web dev`. Next en desarrollo muestra avisos de `style-src` en la consola; la página funciona.
- Producción: `pnpm --filter @glosa/web build` y después `pnpm --filter @glosa/web start`.

## Estructura actual
- `packages/engine`: el motor. Solo exporta un módulo vacío y tiene pruebas de arquitectura.
- `apps/web`: la web con Next.js. Hoy tiene la página de inicio, el 404 y la CSP.
- `docs/`: tareas y arquitectura.
- `.github/`: CI y Dependabot.

Planeado, aún sin crear: `fixtures` (proyectos de referencia).

## Licencia
MIT. Ver `LICENSE`.
