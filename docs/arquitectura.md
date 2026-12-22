# Arquitectura

Describe lo que hay hoy (tarea 0.3). Lo planeado está en `PLAN.md`.

## Monorepo
- Gestor: pnpm 12.30.1. `pnpm-workspace.yaml` declara `packages/*` y `apps/*`; hoy existen `packages/engine` y `apps/web`.
- Los scripts de la raíz (`check`, `typecheck`, `test`, `build`, `e2e`) ejecutan los de cada paquete con `pnpm -r`. `verify` los encadena: `check`, `typecheck`, `test`, `build` y `e2e`.
- Biome da formato y linter. Ignora `.claude`, `docs`, `fixtures` y todo el Markdown.
- `tsconfig.base.json` es estricto (`strict`, `noUncheckedIndexedAccess`, `verbatimModuleSyntax`, entre otros), con `lib: ["es2024"]` y `types: []`.

## Paquete del motor
`packages/engine` (`@glosa/engine`, privado). Su `index.ts` solo tiene `export {};`.
- `src`: código del motor. Su `tsconfig.json` hereda la base.
- `test`: pruebas con Vitest. Su `tsconfig.json` añade `types: ["node"]`.
- `vitest.config.ts` lleva `fsModuleCache: false`: con la caché, los archivos nuevos no se prueban y no avisa.

## Web
`apps/web` (`@glosa/web`, privado). Next 16.5.3, React 19.3.1 y Tailwind 4.3.5 (con `@tailwindcss/turbopack`).
- `src/app`: `layout.tsx`, `page.tsx`, `not-found.tsx` y `globals.css`.
- `src/texts/es.ts`: textos de la interfaz en español.
- `src/proxy.ts` y `src/server/csp.ts`: la CSP (ver abajo).
- `next.config.ts`: cabeceras, imágenes y ajustes de Next.
- `test`: pruebas de Vitest (`csp.test.ts`).
- `e2e`: pruebas de Playwright (`csp.spec.ts`, `page.spec.ts`, `server.spec.ts` y `fixtures.ts`). Cubren CSP, accesibilidad con axe, desbordes a 360 y 320 px, y la página sin JavaScript.

Dos configuraciones de TypeScript, ambas con `types: ["node"]` y `lib` con DOM:
- `tsconfig.json`: `src` y los tipos que genera Next. Lleva `jsx: react-jsx` y el plugin de Next.
- `tsconfig.node.json`: `e2e`, `test` y los archivos de configuración (`next.config.ts`, `playwright.config.ts`, `vitest.config.ts`). Permite importar con la extensión `.ts`.

`typecheck` ejecuta `next typegen` antes de `tsc`: los tipos de las rutas se generan en `.next/types` y el `tsconfig.json` los incluye.

Playwright (`playwright.config.ts`) tiene tres proyectos: `chromium`, `webkit` y `mobile` (Pixel 7 a 360 px). Arranca `pnpm start --port 3100`, por lo que necesita un build previo, y no reutiliza un servidor ya abierto.

### CSP
- Cada petición pasa por `src/proxy.ts`. Genera un nonce aleatorio y pone la CSP en la petición (Next lee de ahí el nonce) y en la respuesta. Sobrescribe la que mande el cliente.
- La política está en `buildDocumentCsp` (`src/server/csp.ts`): `default-src 'self'`, scripts con nonce y `'strict-dynamic'`, `'wasm-unsafe-eval'`, estilos con nonce, `object-src 'none'`, `base-uri 'none'`, `frame-ancestors 'none'`, entre otras.
- `'unsafe-eval'` solo se añade si `NODE_ENV` vale exactamente `development`.
- No lleva `upgrade-insecure-requests`: WebKit lo aplica en `http://localhost` y rompe la página.
- El matcher cubre todo salvo `/_next/static/`. Las peticiones de prefetch también llevan CSP.
- `/_next/static/*` recibe una CSP fija desde `next.config.ts` (`STATIC_ASSET_CSP`), porque un worker se rige por la CSP de su propio script.
- Todo se renderiza por petición (`connection()` en el layout), también el 404: una página prerenderizada no lleva nonce.
- Next prerenderiza un `_global-error` interno sin nonce. El proxy reescribe `/_global-error` a la ruta inexistente `/no-encontrado` y responde nuestro 404. Un `global-error.tsx` propio no lo sustituye.
- Otros ajustes en `next.config.ts`: `images.unoptimized` (sin optimizador, `/_next/image` responde 404), `poweredByHeader: false`, `agentRules: false`, y las cabeceras `X-Content-Type-Options: nosniff` y `Referrer-Policy: no-referrer`.
- En `next dev` aparecen violaciones de `style-src` por los estilos que Next inyecta; en producción no.
- Pendiente: favicon y `global-error.tsx` en español (1.7); comprobar la CSP en Vercel (1.12).

## Barreras de pureza
El motor no debe importar React, Next ni módulos de Node, ni usar red ni DOM. Hay dos barreras.

1. Configuración de TypeScript: `types: []` y `lib: ["es2024"]` en `src` impiden que `process`, `fetch` o `document` compilen.
2. Prueba de arquitectura (`test/architecture.ts` y `test/architecture.test.ts`): `findViolations` recorre el texto de cada archivo de `src` y señala:
   - importaciones de `react`, `react-dom`, `next`, `node:*` y módulos internos de Node;
   - globales prohibidos (`fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `document`, `window`, `navigator`, `localStorage`, `sessionStorage`), también vía `globalThis`, `self` o `window`;
   - directivas `/// <reference ...>`, porque cargan tipos de Node o del DOM y anulan la primera barrera.

   No usa la API del compilador de TypeScript. `architecture-limits.test.ts` cubre entradas límite y tiempos.

### Límites aceptados del detector
No es un analizador sintáctico. Los detalles están en la cabecera de `test/architecture.ts`.
- Una expresión regular tras `)` se lee como división. Si lleva un acento grave, se puede perder el resto del archivo; `fetch` lo sigue parando el compilador.
- Un miembro propio llamado `fetch`, `window` o `document` puede dar un falso positivo. Se renombra.
- Con muchas `=/[` sin cerrar el tiempo es cuadrático. Solo se analiza nuestro `src`.
- No ve `import()` con nombre calculado ni el acceso indirecto a `globalThis`.

## Cadena de suministro
En `pnpm-workspace.yaml`:
- `minimumReleaseAge: 4320` (3 días) con `minimumReleaseAgeStrict`.
- `strictDepBuilds`, `allowBuilds: {}` y `dangerouslyAllowAllBuilds: false`: ningún script de instalación ni compilación.
- `autoInstallPeers: false` y `saveExact: true`: versiones exactas, sin peers automáticos.

Dependencias de desarrollo del motor: `typescript` 7.1.2, `vitest` 5.1.2, `vite` 8.4.4 y `@types/node` 24.19.5. Biome 2.6.11 va en la raíz.

La web añade `@axe-core/playwright` 4.14.1, `@playwright/test` y `playwright-core` 1.66.1, `@types/react` 19.3.4 y `@types/react-dom` 19.3.0. `@types/react`, `@types/react-dom` y `playwright-core` están fuera del `PLAN.md` 3.1 original, anotados después y pendientes del visto bueno de Unai.

## CI
`.github/workflows/ci.yml`, en pull requests y en push a `main`, con permisos de solo lectura y acciones fijadas por hash. Tres jobs en `ubuntu-latest` con Node 24:
- `calidad`: `pnpm install --frozen-lockfile`, `pnpm check` y `pnpm typecheck`.
- `pruebas`: `pnpm install --frozen-lockfile` y `pnpm test`.
- `build-e2e` (15 minutos): instala los navegadores con `playwright install --with-deps chromium webkit`, y ejecuta `pnpm build` y `pnpm e2e`. Aún no se ha ejecutado en Linux: falta abrir el pull request de la 0.3.

`.github/dependabot.yml` revisa npm y GitHub Actions cada semana, con espera de 3 días y agrupando menores y parches.

## Archivos de texto
`.gitattributes` fuerza fin de línea LF y marca `fixtures/**` como sin normalizar.
