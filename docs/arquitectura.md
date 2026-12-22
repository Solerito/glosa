# Arquitectura

Describe lo que hay hoy (tarea 0.2). Lo planeado está en `PLAN.md`.

## Monorepo
- Gestor: pnpm 12.30.1. `pnpm-workspace.yaml` declara `packages/*` y `apps/*`; hoy solo existe `packages/engine`.
- Los scripts de la raíz (`check`, `typecheck`, `test`, `verify`) ejecutan los de cada paquete con `pnpm -r`.
- Biome da formato y linter. Ignora `.claude`, `docs`, `fixtures` y todo el Markdown.
- `tsconfig.base.json` es estricto (`strict`, `noUncheckedIndexedAccess`, `verbatimModuleSyntax`, entre otros), con `lib: ["es2024"]` y `types: []`.

## Paquete del motor
`packages/engine` (`@glosa/engine`, privado). Su `index.ts` solo tiene `export {};`.
- `src`: código del motor. Su `tsconfig.json` hereda la base.
- `test`: pruebas con Vitest. Su `tsconfig.json` añade `types: ["node"]`.
- `vitest.config.ts` lleva `fsModuleCache: false`: con la caché, los archivos nuevos no se prueban y no avisa.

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

Dependencias de desarrollo del motor: `typescript` 7.1.2, `vitest` 5.1.2, `vite` 8.4.4 y `@types/node` 24.19.5. Biome 2.6.11 va en la raíz. `vite` y `@types/node` no figuran en la sección 3.1 de `PLAN.md`; la decisión de añadirlas está pendiente de Unai.

## CI
`.github/workflows/ci.yml`, en pull requests y en push a `main`, con permisos de solo lectura y acciones fijadas por hash. Dos jobs en `ubuntu-latest` con Node 24:
- `calidad`: `pnpm install --frozen-lockfile`, `pnpm check` y `pnpm typecheck`.
- `pruebas`: `pnpm install --frozen-lockfile` y `pnpm test`.

`.github/dependabot.yml` revisa npm y GitHub Actions cada semana, con espera de 3 días y agrupando menores y parches.

## Archivos de texto
`.gitattributes` fuerza fin de línea LF y marca `fixtures/**` como sin normalizar.
