# Tareas de Glosa

El detalle de cada tarea (archivos, dependencias, criterios y verificación) está en la sección 10 de `PLAN.md`.

**Siguiente: 0.5** (la 1.7 también está desbloqueada: solo depende de la 0.3)

Estados: `pendiente`, `en curso`, `hecha`. M = `implementador-motor`, W = `implementador-web`.

## Fase 0: preparación y prueba de lo arriesgado

- **0.1** Plan y subagentes (sesión principal). Depende de: aprobación. Estado: `hecha`
- **0.2** Monorepo, motor vacío y CI (M). Depende de: 0.1 y pnpm instalado. Estado: `hecha`
- **0.3** Web vacía con CSP (W). Depende de: 0.2. Estado: `hecha`
- **0.4** Gramáticas en Node (M). Depende de: 0.2. Estado: `hecha`
- **0.5** Prueba en el worker con proyectos reales (W). Depende de: 0.3 y 0.4. Estado: `pendiente`

## Fase 1: recorrido completo con TypeScript

- **1.1** Modelo y contratos (M). Depende de: 0.5. Estado: `pendiente`
- **1.2** Entrada e inventario (M). Depende de: 1.1. Estado: `pendiente`
- **1.3** Adaptador TypeScript: símbolos (M). Depende de: 1.1. Estado: `pendiente`
- **1.4** Enlazador y relaciones (M). Depende de: 1.3. Estado: `pendiente`
- **1.5** Endpoints, cobertura y secretos (M). Depende de: 1.4. Estado: `pendiente`
- **1.6** Referencia y Markdown (M). Depende de: 1.5. Estado: `pendiente`
- **1.7** Sistema visual (W). Depende de: 0.3. Estado: `pendiente`
- **1.8** Subir, revisar y analizar (W). Depende de: 1.6 y 1.7. Estado: `pendiente`
- **1.9** Repositorios de GitHub (W). Depende de: 1.8. Estado: `pendiente`
- **1.10** Referencia y ficha de función (W). Depende de: 1.8. Estado: `pendiente`
- **1.11** Buscador, cobertura y guardado (W). Depende de: 1.10. Estado: `pendiente`
- **1.12** Exportar, privacidad y primer despliegue (W). Depende de: 1.9 y 1.11. Estado: `pendiente`

## Fase 2: README y diagramas

- **2.1** Hechos del proyecto (M). Depende de: 1.6. Estado: `pendiente`
- **2.2** Generador de README (M). Depende de: 2.1. Estado: `pendiente`
- **2.3** Editor de README (W). Depende de: 2.2. Estado: `pendiente`
- **2.4** Diferencias con el README existente (W). Depende de: 2.3. Estado: `pendiente`
- **2.5** Grafos (M). Depende de: 1.6. Estado: `pendiente`
- **2.6** Entidad-relación (M). Depende de: 1.6. Estado: `pendiente`
- **2.7** Colocación y formatos (M). Depende de: 2.5 y 2.6. Estado: `pendiente`
- **2.8** Lienzo (W). Depende de: 2.7. Estado: `pendiente`
- **2.9** Pantalla de diagramas (W). Depende de: 2.8. Estado: `pendiente`

## Fase 3: Python y C#

- **3.1** Python: símbolos (M). Depende de: 1.6. Estado: `pendiente`
- **3.2** Python: relaciones y endpoints (M). Depende de: 3.1. Estado: `pendiente`
- **3.3** C#: símbolos (M). Depende de: 1.6. Estado: `pendiente`
- **3.4** C#: relaciones y endpoints (M). Depende de: 3.3. Estado: `pendiente`
- **3.5** Lenguajes en la web (W, con una entrega previa de M). Depende de: 3.2 y 3.4. Estado: `pendiente`

## Fase 4: explicaciones y comentarios

- **4.1** Contexto, prompt y validación (M). Depende de: 1.6. Estado: `pendiente`
- **4.2** Servidor de IA (W). Depende de: 4.1. Estado: `pendiente`
- **4.3** Explicación al margen (W). Depende de: 4.2. Estado: `pendiente`
- **4.4** Comentarios y parche (M). Depende de: 4.1. Estado: `pendiente`
- **4.5** Comentarios que faltan en la web (W). Depende de: 4.3 y 4.4. Estado: `pendiente`

## Fase 5: pulido y cierre

- **5.1** Exportar a Obsidian (M y luego W (solo la opción)). Depende de: 2.9. Estado: `pendiente`
- **5.2** Exportar web estática (M y luego W (solo la opción)). Depende de: 2.9. Estado: `pendiente`
- **5.3** Rendimiento (M y W, por turnos). Depende de: 3.5. Estado: `pendiente`
- **5.4** Accesibilidad y móvil (W). Depende de: 4.5 y 5.2. Estado: `pendiente`
- **5.5** Auditoría de seguridad (guardian, arregla quien toque). Depende de: 5.4. Estado: `pendiente`
- **5.6** Glosa documenta Glosa y versión 1.0 (W y documentador). Depende de: 5.5. Estado: `pendiente`

## Registro de tareas cerradas

### 0.1 Plan y subagentes (2026-12-22)
- Hecho: `PLAN.md`, `CLAUDE.md`, los cinco subagentes, el hook `limit-paths.mjs` y `.claude/settings.json`.
- Comprobado: el hook a mano, con ruta permitida, prohibida, con `../` y entrada vacía. `pnpm verify` aún no existe.
- Queda para el principio de la 0.2: ver que los subagentes arrancan con su modelo y que el hook impide al `probador` editar `README.md`.

### 0.2 Monorepo, motor vacío y CI (2026-12-23)
- Rama: `tarea/0.2-monorepo`.
- Hecho: monorepo pnpm (`pnpm-workspace.yaml`, `package.json`), Biome, `tsconfig.base.json`, `.gitignore`, `.gitattributes`, paquete `packages/engine` con `src/index.ts` vacío, prueba de arquitectura, CI en `.github/workflows/ci.yml` y `.github/dependabot.yml`. Documentación: `README.md` y `docs/arquitectura.md`.
- Comprobado, en local y en Windows: `pnpm verify` en verde, con 2 archivos de prueba y 79 pruebas. Instalación limpia de 42 paquetes, sin scripts de instalación ni de compilación.
- CI de GitHub en verde en el pull request 1 (`calidad` y `pruebas`, en Linux).
- Comprobado de la 0.1: el hook bloqueó al `probador` cuando intentó crear `README.md`, y los subagentes arrancan con el modelo de su archivo.
- Decisiones (baratas de deshacer):
  - Biome 2.6.11 y no 2.6.12, como dice el plan: la 2.6.12 se publicó el 2026-12-22 y la bloquea `minimumReleaseAge`. El plan ya prevé usar la anterior.
  - Dos dependencias de desarrollo fuera de `PLAN.md` 3.1: `vite` 8.4.4 (`peerDependency` obligatoria de Vitest 5, con `autoInstallPeers` apagado) y `@types/node` 24.19.5 (tipos solo para las pruebas). Añadidas a esa sección el 2026-12-23, con el visto bueno de Unai.
  - Pureza del motor con dos barreras (configuración de TypeScript y prueba de arquitectura); ver `docs/arquitectura.md`.
- Hallazgo del `probador`, ya corregido (medio): una directiva `/// <reference>` en `src` anulaba la barrera del compilador. Ahora el detector la señala. Se retiraron 9 pruebas de casos leves del detector; sus límites están en la cabecera de `packages/engine/test/architecture.ts`.
- Resuelto después: el pull request 1 está fusionado y Dependabot entiende el lockfile de pnpm 12 (abrió el pull request 2 con la CI en verde).
- Para las tareas siguientes (propuestas, no hechas):
  - 0.4: al añadir `web-tree-sitter`, comprobar que `process` y `fetch` siguen sin compilar en `src`, porque los tipos de una dependencia pueden traer su propia directiva. Propuesta sin aprobar: pasar la prueba de arquitectura a tree-sitter y borrar el tokenizador hecho a mano.

### 0.3 Web vacía con CSP (2026-12-23)
- Rama: `tarea/0.3-web-vacia-csp`.
- Hecho:
  - `apps/web` (`@glosa/web`): Next.js 16.5.3, página de inicio y página 404 en español, Tailwind, textos en `src/texts/es.ts`.
  - CSP con nonce por petición en `src/proxy.ts`; la política está en `src/server/csp.ts`. Detalle en `docs/arquitectura.md`.
  - Pruebas: Vitest en `test/` y Playwright en `e2e/` (Chromium, WebKit y móvil de 360 px).
  - `pnpm build` y `pnpm e2e` en la raíz, ya dentro de `verify`; job `build-e2e` en la CI.
- Comprobado por la sesión principal, en local y en Windows, el 2026-12-23: `pnpm verify` en verde. 10 pruebas en web y 79 en el motor. E2E: 70 en verde y 11 saltadas con motivo (HTTP puro fuera de Chromium y foco con tabulador en WebKit).
- CI de GitHub en verde en el pull request 3 (`calidad`, `pruebas` y `build-e2e`, en Linux), con los mismos números de E2E. `build-e2e` tardó 7 minutos, casi todos antes de compilar; las pruebas, 16 segundos.
- Visto además a mano en Brave, a petición de Unai: la página hidrata, el 404 y su enlace con teclado funcionan, y un estilo, un `onerror` y una petición externa inyectados se bloquean. En Brave no se comprobaron 360 px, el modo claro ni las violaciones durante la carga; eso lo cubre Playwright.
- Hallazgo del `probador`, ya corregido (grave por criterio incumplido, impacto real bajo): Next prerenderiza un `_global-error` interno, sin nonce, en inglés y cacheable un año, y lo servía en `/_global-error`. Un `global-error.tsx` propio no lo sustituye. El proxy reescribe esa ruta a una inexistente y sale nuestro 404. Se usa una ruta inexistente y no `/_not-found`, porque esta respondía 200 con la cabecera `rsc: 1`.
- Decisiones (baratas de deshacer):
  - Todo se renderiza por petición (`connection()` en el layout), también el 404: una página prerenderizada no lleva nonce.
  - Sin `upgrade-insecure-requests`: WebKit lo aplica en `http://localhost` y rompe la página.
  - Tres dependencias de desarrollo fuera del plan original, ya anotadas en `PLAN.md` 3.1: `@types/react`, `@types/react-dom` y `playwright-core`. Pendientes del visto bueno de Unai al revisar el pull request.
- Queda:
  - Propuesta sin aprobar: que Dependabot ignore las versiones mayores de `@types/node`; el proyecto usa Node 24.
- Después de fusionar: los pull requests 2 (`@types/node` 26 en el motor) y 3 (`@types/node` 24 en la web) se fusionaron seguidos y Git mezcló mal `pnpm-lock.yaml`. La CI de `main` falló con `ERR_PNPM_LOCKFILE_MISSING_DEPENDENCY`. Se arregla volviendo a la 24 en el motor.
- Para las tareas siguientes (no hecho):
  - `next dev` muestra violaciones de `style-src` por los estilos que Next inyecta en desarrollo. La página funciona y en producción no ocurre.
  - 1.7: favicon (hoy `/favicon.ico` renderiza el 404 completo) y `global-error.tsx` en español. Un 500 real podría seguir enseñando la página interna de Next en inglés; no se ha encontrado forma de provocarlo desde fuera.
  - 1.12: comprobar la CSP en Vercel; la barra de las vistas previas quedará bloqueada por ella.

### 0.4 Gramáticas en Node (2026-12-23)
- Rama: `tarea/0.4-gramaticas-node`.
- Hecho: `createCodeParser` en `packages/engine/src/parsing` (carga perezosa de gramáticas, reloj y señal inyectados, árbol solo dentro de `use`), `pnpm grammars` (`scripts/copy-grammars.mjs`), `fixtures/projects/` (TypeScript, JavaScript, Python y C#) y pruebas con hostiles, memoria, pila y cuelgues. Detalle en `docs/arquitectura.md`.
- Comprobado, en local y en Windows: 169 pruebas en el motor. `pnpm verify` en verde (además, 10 pruebas en web y 70 E2E, con 11 saltadas con motivo). CI de GitHub: pendiente.
- Ninguna gramática ha tenido que recompilarse; cargan en menos de 10 ms.
- Hallazgos corregidos, en dos rondas:
  - `probador`: desbordamiento de la pila de serie y agotamiento de 2 GB de memoria (graves).
  - `guardian`: un cuelgue con 2050 repeticiones de `;!` que el límite de tiempo no cortaba (grave); daño silencioso y fuga de memoria con una gramática truncada (medios).
- Decisiones:
  - Pila (4 MiB) y tope de memoria (512 MiB) propios.
  - Un parser por análisis.
  - `crashed` en vez de intentar seguir con un runtime dañado.
  - TypeScript y TSX usan las consultas de `tree-sitter-javascript` 0.23.1, dependencia de `tree-sitter-typescript`.
- Requisitos para la 0.5 (no hecho):
  - Ante `crashed`, terminar el worker y crear otro, saltando ese archivo. Ante `RuntimeCrashedError`, hacer lo mismo y reintentar el archivo.
  - Con `RuntimeLoadError`, no pasar al archivo siguiente.
  - Un vigilante fuera del worker que lo termine si un archivo supera el límite más un margen.
  - Un solo `createCodeParser` por worker; nadie más llama a `Parser.init`.
  - Enganchar `pnpm grammars` al build de la web.
  - Es probable que `apps/web/tsconfig.json` necesite `skipLibCheck` (sin probar).
  - Confirmar la pila de 4 MiB en Chromium, WebKit y Firefox.
- Para la 1.3: la gramática de TypeScript no reconoce `for (using x of y)` (tampoco con `await`), `static accessor`, la varianza en clases (`class A<in T>`), `export type * from`, `export * as ns from 'a' with {…}`, `import defer` ni `import source`.
- Para la 3.1: la gramática de Python no reconoce `class A[T = int]`.
- Propuesta de la 0.2 sobre la prueba de arquitectura (pasarla a tree-sitter y borrar el tokenizador a mano): sigue sin aprobar y no se ha hecho.
