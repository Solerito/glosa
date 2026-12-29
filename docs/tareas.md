# Tareas de Glosa

El detalle de cada tarea (archivos, dependencias, criterios y verificación) está en la sección 10 de `PLAN.md`.

**En marcha: 3.10**, lo que dejó la 3.9. Su especificación, `docs/specs/fase-3/3.10-lo-que-dejo-la-3.9.md`, la aprobó Unai el 2026-12-29. Va por bloques, con un pull request cada uno: A (claves, fusionado en el pull request 41), B (motor, hecho y pendiente de su pull request), C (web, por hacer) y D (revisión previa a la fase 4, por hacer). Lo siguiente: el pull request de B y, después, C. La 3.9, el repaso de todo lo hecho, está hecha: 24 rondas y 230 fallos apuntados (4 graves, 63 medios, 163 leves), al cerrarla 184 arreglados, 45 leves pendientes (la 3.10 los va cerrando: quedan 11) y 1 que se queda así, en `docs/specs/fase-3/3.9-repaso.md`. Al terminar la 3.10 y antes de la fase 4, una comparación con herramientas parecidas (DeepWiki, GitDiagram y otras) sobre un mismo repositorio público: qué tiene Glosa que las demás no, y al revés; la pidió Unai el 2026-12-30. La fase 4 sigue bloqueada por Unai.

Estados: `pendiente`, `en curso`, `hecha`. M = `implementador-motor`, W = `implementador-web`.

## Fase 0: preparación y prueba de lo arriesgado

- **0.1** Plan y subagentes (sesión principal). Depende de: aprobación. Estado: `hecha`
- **0.2** Monorepo, motor vacío y CI (M). Depende de: 0.1 y pnpm instalado. Estado: `hecha`
- **0.3** Web vacía con CSP (W). Depende de: 0.2. Estado: `hecha`
- **0.4** Gramáticas en Node (M). Depende de: 0.2. Estado: `hecha`
- **0.5** Prueba en el worker con proyectos reales (W). Depende de: 0.3 y 0.4. Estado: `hecha`

## Fase 1: recorrido completo con TypeScript

- **1.1** Modelo y contratos (M). Depende de: 0.5. Estado: `hecha`
- **1.2** Entrada e inventario (M). Depende de: 1.1. Estado: `hecha`
- **1.3** Adaptador TypeScript: símbolos (M). Depende de: 1.1. Estado: `hecha`
- **1.4** Enlazador y relaciones (M). Depende de: 1.3. Estado: `hecha`
- **1.5** Endpoints, cobertura y secretos (M). Depende de: 1.4. Estado: `hecha`
- **1.6** Referencia y Markdown (M). Depende de: 1.5. Estado: `hecha`
- **1.7** Sistema visual (W). Depende de: 0.3. Estado: `hecha`
- **1.8** Subir, revisar y analizar (W). Depende de: 1.6 y 1.7. Estado: `hecha`
- **1.9** Repositorios de GitHub (W). Depende de: 1.8. Estado: `hecha`
- **1.10** Referencia y ficha de función (W). Depende de: 1.8. Estado: `hecha`
- **1.11** Buscador, cobertura y guardado (W). Depende de: 1.10. Estado: `hecha`
- **1.12** Exportar, privacidad y primer despliegue (W). Depende de: 1.9 y 1.11. Estado: `hecha`

## Fase 2: README y diagramas

- **2.1** Hechos del proyecto (M). Depende de: 1.6. Estado: `hecha`
- **2.2** Generador de README (M). Depende de: 2.1. Estado: `hecha`
- **2.3** Editor de README (W). Depende de: 2.2. Estado: `hecha`
- **2.4** Diferencias con el README existente (W). Depende de: 2.3. Estado: `hecha`
- **2.5** Grafos (M). Depende de: 1.6. Estado: `hecha`
- **2.6** Entidad-relación (M). Depende de: 1.6. Estado: `hecha`
- **2.7** Colocación y formatos (M). Depende de: 2.5 y 2.6. Estado: `hecha`
- **2.8** Lienzo (W). Depende de: 2.7. Estado: `hecha`
- **2.9** Pantalla de diagramas (W). Depende de: 2.8. Estado: `hecha`

## Fase 3: Python y C#

- **3.1** Python: símbolos (M). Depende de: 1.6. Estado: `hecha`
- **3.2** Python: relaciones y endpoints (M). Depende de: 3.1. Estado: `hecha`
- **3.3** C#: símbolos (M). Depende de: 1.6. Estado: `hecha`
- **3.4** C#: relaciones y endpoints (M). Depende de: 3.3. Estado: `hecha`
- **3.5** Lenguajes en la web (W, con una entrega previa de M). Depende de: 3.2 y 3.4. Estado: `hecha`
- **3.6** Ampliar el tapado de claves, en todos los lenguajes (M). Añadida el 2026-12-25 a petición de Unai. Depende de: 3.5. Estado: `hecha`
- **3.7** Rutas de FastAPI que faltan: `add_api_route` y `websocket` (M, y W para la prueba E2E). Añadida el 2026-12-25, al revisar Unai la 3.2. Especificación en `docs/specs/fase-3/3.7-rutas-de-fastapi-que-faltan.md`, aprobada por Unai el 2026-12-25. Depende de: 3.6. Estado: `hecha`
- **3.8** Claves que siguen a la vista: los límites que dejó la 3.6 (M). Añadida el 2026-12-25 a petición de Unai. Especificación en `docs/specs/fase-3/3.8-claves-que-siguen-a-la-vista.md`, aprobada por Unai el 2026-12-25. Depende de: 3.7. Estado: `hecha`
- **3.9** Repaso de todo lo hecho, de la 0.1 a la 3.8 (guardian y probador; arregla quien toque). Añadida el 2026-12-25 a petición de Unai. Depende de: 3.8. Estado: `hecha`
- **3.10** Lo que dejó la 3.9 (M y W). Unai juntó aquí todo el 2026-12-29. Especificación en `docs/specs/fase-3/3.10-lo-que-dejo-la-3.9.md`, aprobada por Unai el 2026-12-29. Va antes de la fase 4. Depende de: 3.9. Estado: `en curso`
  - Bloque A (R1 a R9, claves): hecho, en el pull request 41. Tapa las claves de comentarios, órdenes y configuración que faltaban, sin dejar a la vista nada de lo que ya se tapaba. Límites en `docs/arquitectura.md`, «Secretos». El 219 sigue pendiente.
  - Bloque B (R10 a R19, motor y un remate en la web): hecho; pendiente de su pull request. Prefijos por todos los niveles, rutas nuevas (`fastify-plugin`, `NewVersionedApi`, NestJS heredadas y `@Sse`), lo dudoso sale probable o con aviso, comentarios y `partial` de C#, «Puede que llame a» sin privados de otra clase, Compose, .NET, PDM, SQL, README, zip y diagramas. La 190 queda a medias y sigue pendiente.
  - Por hacer: C (R20 a R25, web) y D (R27 a R29, revisión previa a la fase 4).
  - En el C entra, de la 3.7: que la ficha de función enseñe las rutas que atiende, en todos los lenguajes.
  - Nada de lo que hoy se tapa puede quedar a la vista.

## Fase 4: explicaciones y comentarios

**Bloqueada por Unai (2026-12-25).** No se empieza, ni se hace ninguna prueba con IA, hasta que estén hechas la 3.6, la 3.8, la 3.10 y una revisión de todo lo que podría salir del navegador, y Unai dé el visto bueno.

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

## Para Unai
Solo lo puede hacer él.
- Descargar un SVG y un PNG a mano, también en un iPhone.
- Pegar en GitHub los cinco diagramas del ejemplo en Mermaid, para ver que los pinta.
- Probar los diagramas en un móvil de verdad y con VoiceOver.
- Dar el visto bueno para empezar la fase 4, cuando esté hecha la 3.10.

Lo demás que había aquí está en la 3.10.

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
  - Resuelto en la 1.7: favicon (`/favicon.ico` ya no renderiza el 404 completo) y `global-error.tsx` en español. Un 500 real no se ha podido provocar desde fuera.
  - 1.12: comprobar la CSP en Vercel; la barra de las vistas previas queda bloqueada por ella. Hecho en R17.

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
- Requisitos para la 0.5 (resueltos en la 0.5, incluida la pila de 4 MiB en los tres navegadores):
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

### 0.5 Prueba en el worker con proyectos reales (2026-12-23)
- Rama: `tarea/0.5-worker-proyectos-reales`.
- Hecho: worker y supervisor (`apps/web/src/worker`), página provisional `/laboratorio`, banco `bench:worker`, pruebas unitarias y `e2e/lab.spec.ts`. `dev` y `build` de la web copian las gramáticas. Detalle en `docs/arquitectura.md`.
- Resultado: los objetivos medidos de `PLAN.md` 4.5 se cumplen y se sigue con el plan. Medidas, reservas y lo que queda sin comprobar en `docs/pruebas/tree-sitter-en-worker.md`.
- Comprobado, en local y en Windows: `pnpm verify` en verde. 169 pruebas en el motor y 61 en web. E2E: 142 pasadas y 11 saltadas (Chromium, WebKit y móvil). CI de GitHub en verde en el pull request 6, ya fusionado.
- Firefox 162.0.1 de Playwright, a mano y fuera de la configuración, antes de las correcciones finales: 41 pasadas y 5 saltadas.
- Hallazgos corregidos, en una ronda:
  - Medio: tras fallar la descarga de una gramática, el siguiente análisis no la reintentaba y daba otro motivo.
  - Medio: si la primera gramática pedida se colgaba, se perdía todo el trabajo, también con un worker ya usado.
  - Leves: tope de reinicios por gramática cuando el worker muere al cargarla, avisos falsos del laboratorio, foco al cancelar, avisos fuera de la región viva y dos pruebas que no comprobaban lo que decían.
- Decisiones (baratas de deshacer):
  - 1 MB son 1.048.576 bytes.
  - Vigilante de 1 s sobre los 2 s por archivo; arranque 15 s, carga 30 s, lectura 10 s y 2 reintentos.
  - El worker se reutiliza entre análisis; tras cancelar se crea otro.
  - «El runtime funciona» no se olvida al crear otro worker.
- Pendiente:
  - Resuelto en la 1.8: el protocolo definitivo (`packages/engine/src/protocol.ts`, definido en la 1.1) sustituye a `apps/web/src/worker/protocol.ts`.
  - Resuelto en la 1.2 (motor) y en la 1.8 (web): carpetas ignoradas; `bin`, `out` y `build` solo se saltan si la raíz no tiene `.gitignore`.
  - Resuelto en la 1.7: `translate="no"` en rutas y código, para que el traductor del navegador no los envíe fuera; `tabular-nums` en cifras; estado `hover` en los botones.
  - Resuelto en la 1.8: probar lecturas en paralelo, por la lentitud de la primera lectura.
  - Resuelto en la 1.8, al borrar `/laboratorio`: borrar `es.lab`; llevar a la pantalla definitiva las pruebas de `e2e/lab.spec.ts` sobre CSP del worker, peticiones externas y archivos hostiles; decidir qué pasa con `bench/`, que depende de esa página.
  - Resuelto en la 1.12: `e2e/bundle.spec.ts` vigila en CI los 200 kB de JavaScript inicial (`PLAN.md` 4.5).
  - Resuelto en la 1.3 (fuera de la tarea): `next dev` creaba un `AGENTS.md` en `apps/web` pese a `agentRules: false`. Con `experimental.agentUpgrade: false` ya no lo crea.

### 1.1 Modelo y contratos (2026-12-23)
- Rama: `tarea/1.1-modelo-y-contratos`.
- Especificación: `docs/specs/fase-1/1.1-modelo-y-contratos.md`, aprobada por Unai, con cambios aprobados tras la prueba y la revisión.
- Hecho: tipos del modelo, identificadores y `readStoredProject` en `packages/engine/src/model`; `protocol.ts`; `adapters/types.ts`; prueba de capas del motor. Añadidas `zod` 4.6.7 y `fast-check` 5.0.1 (solo pruebas). Detalle en `docs/arquitectura.md`.
- Comprobado: 450 pruebas en el motor (antes 169) y 61 en web. Validar 1.000 archivos, 20.026 símbolos y 46 MB tarda unos 0,3 s en Node en el portátil. `pnpm verify` en verde en Windows, con 142 E2E pasados y 11 saltados. CI de GitHub: pendiente.
- Revisión: sin hallazgos graves. Una ronda de correcciones.
- Pendiente:
  - Resuelto en la 1.2: las rutas inseguras no entran en el inventario y van en un diagnóstico `unsafe-path` con `at: null` y la ruta en `params.path`. Afecta también a nombres legales en Linux y macOS, como `a\b.ts` o `C:x`.
  - Resuelto en la 1.3: `createSymbolIds` numera la `n` de `symbolId`. Un `@throws` sin tipo va como `""`.
  - 1.4: el enlazador rellena `handlerId` desde `ExtractedEndpoint.handler`.
  - Resuelto en la 1.6: probar que lo que produce `analyzeProject` pasa por `readStoredProject`, que es más estricto que los tipos. `adapters` y `generators` no pueden importar `security`: las funciones se pasan desde `analyze.ts`.
  - Resuelto en la 1.8: la web adopta `packages/engine/src/protocol.ts`.
  - Resuelto en la 1.8: `analyze` no lleva presupuesto de tiempo; cada intento tiene sus 120 s (decisión 3 de la especificación, por revisar).
  - Resuelto en la 1.8 para los mensajes, probados en navegador. Resuelto en la 1.11: el worker valida con `readStoredProject` lo guardado al abrirlo.
  - Resuelto en la 2.1: todo dato encontrado cita al menos un origen, también `structure`. La raíz del proyecto no se puede escribir como `""` ni `"."`.
  - Resuelto en la 2.6: código `schema-unsupported` para lo que no se entiende.
  - 4.1: `z.config({ jitless: true })` solo sirve si se ejecuta antes de crear esquemas. Al añadir los de `explain/` conviene un módulo común que configure `zod`.

### 1.2 Entrada e inventario (2026-12-23)
- Rama: `tarea/1.2-entrada-e-inventario`.
- Especificación: `docs/specs/fase-1/1.2-entrada-e-inventario.md`, aprobada por Unai. Los cambios posteriores a la aprobación están pendientes de su visto bueno en el pull request.
- Hecho: `openInput` y `omittedFolderReason` en `packages/engine/src/input`, con lector de zip y de `.gitignore` propios; zips en `fixtures/github`, `fixtures/malicious` y `fixtures/windows`. Sin dependencias nuevas. Detalle en `docs/arquitectura.md`.
- Comprobado: 693 pruebas en el motor (antes 450) y 61 en web. En Node, en el portátil: 20.000 entradas en 0,6 s sin reglas y de 1,2 a 1,4 s con 331 reglas; con 1.000 archivos y 8 MB, abrir 25 ms y leer 0,5 s. Los zips de `fixtures/` se abrieron y leyeron a mano en Chromium y WebKit. `pnpm verify` en verde en Windows, con 142 E2E pasados y 11 saltados. CI de GitHub: pendiente.
- Hallazgos corregidos, en una ronda:
  - Grave: un `.gitignore` con textos de 1.000 caracteres se saltaba el tope de pasos.
  - Medio: 1 MB de deflate sin salida tardaba 24 s con `fflate`.
  - Medio: `proj/C:/a.ts` quedaba como ruta insegura al quitar la raíz.
  - Medio: los nombres en CP437 ocupaban 849 MB con 26 MB de nombres.
- Tras abrir el pull request:
  - Los zips de `Compress-Archive` (PowerShell 5.1), que separan con `\`, se leen bien (R21).
  - La prueba de la bomba falló en la CI y no en Windows: Node encola 64 KB comprimidos en Linux y 16 en Windows. La salida se cortaba igual en los dos; se corrigió la prueba.
- Pendiente:
  - Resuelto en la 1.6: `analyzeProject` llama siempre a `select()`, aunque sea con `[]`, porque de ahí salen `too-many-files` y `no-supported-files`.
  - Resuelto en la 1.8: `apps/web/src/worker/files.ts` se sustituye por `omittedFolderReason`.
  - Resuelto en la 1.8: los E2E leen un zip en los dos navegadores (hay dos en `fixtures/`).
  - Resuelto en la 1.8: textos de `limit-reached` según `params.limit` (`gitignore` o `included-files`).
  - Resuelto en la 1.8: el motor sigue leyendo de una en una; la web adelanta las lecturas de carpetas.
  - Resuelto en la 1.8: un `arrayBuffer()` que no termina bloquea las lecturas siguientes; lo cubre el vigilante.
  - 1.9: el repositorio `Solerito/glosa` está en privado y GitHub responde 404 a su zip sin cuenta.
  - Resuelto en la 2.1: `read()` no entrega los `.env`. Se decidió no leerlos: los nombres salen de `.env.example`, `.env.sample`, `.env.template` y Compose.
  - Sin comprobar: zips del Finder de macOS y el pico de memoria.

### 1.3 Adaptador TypeScript: símbolos (2026-12-23)
- Rama: `tarea/1.3-adaptador-typescript-simbolos`.
- Especificación: `docs/specs/fase-1/1.3-adaptador-typescript-simbolos.md`, aprobada por Unai. R16 y R23 cambiaron tras la revisión, también aprobados. También las precisiones que se añadieron en el pull request.
- Hecho: `languageAdapters` (TypeScript y JavaScript) en `packages/engine/src/adapters`, `createSymbolIds`, `fixtures/broken`, `expected.json` en `ts-basic` y `js-basic` y `scripts/expected-fixtures.mjs`. Detalle en `docs/arquitectura.md`.
- Comprobado, en local y en Windows: 1135 pruebas en el motor (antes 693) y 61 en web; 142 E2E pasados y 11 saltados. CI de GitHub en verde en el pull request 9. En Node, en el portátil: 1.000 archivos y 10,1 MB, 6,7 s de análisis y 2,6 s de extracción.
- Hallazgos corregidos, en una ronda y tres retoques de la sesión principal:
  - Grave: `declare` repetido desbordaba la pila con 24 KB.
  - Grave: el tope de salida contaba caracteres en vez de bytes.
  - Medio: las variables locales de una función sin cerrar salían como símbolos del módulo.
  - Medio: el comentario de una declaración omitida pasaba a ser el del módulo.
  - Medio: costes cuadráticos con huecos en blanco.
  - Medio: un `require` reexportado salía sin su origen.
  - Medio: una interfaz salía como exportada por compartir nombre con una constante.
- Límites conocidos:
  - Un paréntesis, corchete, cadena o plantilla sin cerrar puede perder lo que viene detrás, también lo exportado.
  - En JavaScript, la función pegada a una marca de conflicto de Git puede perderse.
  - Con `export` solo en su línea y la función debajo, no sale exportada.
  - `global {}` sin `declare` dentro de `declare module`.
  - Un archivo de 1 MB con un nombre y `{` repetido tarda 3 s en extraerse, por encima del margen del vigilante.
  - Las firmas de una función con `satisfies` o `as` no enseñan ese tipo.
- Pendiente:
  - 1.4: rellenar `imports`, `references`, `complexity` y `throws`. `export =` y `module.exports = x` salen como `default`. Un `require` reexportado ya trae `from`.
  - Resuelto en la 1.5: funciones para tapar secretos en firmas, decoradores, `valueType` y valores por defecto. Aplicadas en la 1.6.
  - Resuelto en la 1.6: `@fileoverview Texto` deja vacío el resumen del módulo y el texto queda en `tags`; la referencia lo usa como descripción.
  - Resuelto en la 1.8: `limit-reached` con `params.limit` `symbols` y `depth` necesita texto.

### 1.4 Enlazador y relaciones (2026-12-23)
- Rama: `tarea/1.4-enlazador-y-relaciones`.
- Especificación: `docs/specs/fase-1/1.4-enlazador-y-relaciones.md`. No se paró a aprobarla porque Unai pidió hacer la tarea directamente; la revisa en el pull request.
- Hecho: `linkProject` en `packages/engine/src/linking`; en el adaptador, imports, llamadas, herencia, complejidad, errores y `resolveImport`; `fixtures/projects/ts-workspace`. Detalle en `docs/arquitectura.md`.
- Comprobado: 1.625 pruebas en el motor (antes 1.135) y 61 en web. Con StepScope, Navaja, finance-web y este repositorio no sale ningún import no encontrado que sea falso; los únicos tres son de `fixtures/`, a propósito. En Node, en el portátil, con 1.000 archivos y 8,6 MB: 9,8 s de análisis y extracción, de los que 4,9 s son extraer, y 0,3 s enlazar. La extracción de la 1.3 (2,6 s) se midió con otro corpus: no se comparan. `pnpm verify` en verde en Windows, con 142 E2E pasados y 11 saltados. CI de GitHub: pendiente.
- Hallazgos corregidos, en dos rondas:
  - Grave: un paquete propio con `dist` en la carpeta subida quedaba desconectado sin aviso.
  - Grave: un destino de salida inexistente acababa en `src/index.ts`.
  - Grave: `ITEMS.map()`, con `ITEMS` importado, enlazaba con cualquier método `map` del proyecto.
  - Grave: configuraciones hostiles de 1 MB colgaban el enlazado o llenaban la memoria.
  - Medio: avisos falsos de import no encontrado al agotarse los pasos.
  - Medio: `handlerId` se rellenaba con una suposición.
  - Medio: avisos sin tope.
  - Medio: `add` de `Set` se tomaba por un método del proyecto.
  - Medio: `@nestjs/common` se daba por no encontrado con un alias `@*`.
  - Medio: un `lib/` escrito a mano se cambiaba por el archivo de `src` que se llamaba igual.
  - Medio: con rutas muy hondas, el tope de pasos tardaba minutos en llegar.
- Límites conocidos: los del final de la especificación.
- Pendiente:
  - Resuelto en la 1.5: el enlazador no sabe si el nombre de un `handler`, un `router` o un `child` es de una variable local; el adaptador tiene que preguntárselo a sus ámbitos (`ScopeLog`) antes de entregarlo.
  - Resuelto en la 1.5: poner tope a los endpoints por archivo. `handlerId` solo se rellena si es `exact`. Aplicar los montajes.
  - Resuelto en la 1.6: `analyzeProject` pasa a `linkProject` todas las rutas del inventario, también las saltadas, y el texto de manifiestos y configuración.
  - Resuelto en la 1.8: `limit-reached` con `params.limit` `references`, `relations`, `unresolved-imports`, `link-steps` y `call-targets` necesita texto. También `unresolved-import`.
  - Resuelto en la 1.10: las llamadas `inferred` y `ambiguous` son las «posibles».
  - Resuelto en la 3.2 para Python (`import *` y `static` desde `self`) y en la 3.4 para C# (namespaces, `using` y `static`), cambiando el enlazador; por revisar por Unai. 3.2 y 3.4: el enlazador no cubre lo propio de Python y C#, así que el criterio de `PLAN.md` «no toca nada fuera de su adaptador» no se podrá cumplir tal cual. Decidirlo con Unai al especificar la 3.2. Falta:
    - Un namespace repartido en varios archivos (hoy sale `ambiguous` y son todos).
    - `from x import *` y `using` como origen de nombres sueltos.
    - `static` accesible desde `self` o sin receptor.
    - Resuelto en la 3.1: que un método buscado por nombre no salte de un lenguaje a otro.

### 1.7 Sistema visual (2026-12-24)
- Rama: `tarea/1.7-sistema-visual`.
- Especificación: `docs/specs/fase-1/1.7-sistema-visual.md`, aprobada por Unai el 2026-12-23. R9 se aclaró el 2026-12-24, con su visto bueno.
- Hecho: tokens y tema en `globals.css`, fuentes propias en `apps/web/src/fonts`, piezas en `apps/web/src/components` (con el código anotado), favicon, página de error general y la página provisional `/muestras`. La portada, el 404 y `/laboratorio` usan las piezas. Detalle en `docs/arquitectura.md`.
- Comprobado: 142 pruebas en web (antes 61) y 1.625 en el motor; E2E 283 pasados y 14 saltados. Las dos fuentes pesan 112 kB. `pnpm verify` en verde en Windows. CI de GitHub: pendiente.
- Capturas: Unai vio `/muestras` y las aprobó el 2026-12-24.
- Hallazgos corregidos, en una ronda:
  - Grave: en móvil, seguir un enlace del índice devolvía la página arriba.
  - Grave: con notas anidadas, cada una quedaba a cientos de píxeles de su llave.
  - Medio: enlaces sueltos de 24 px.
  - Medio: `AnnotatedCode` repintaba todo el código con cada cambio.
  - Medio: «Saltar al contenido» cambiaba el fragmento, que guardará el estado.
- Decisiones (baratas de deshacer):
  - Ninguna nota elegida al entrar.
  - Portada sin cabecera.
  - Enlaces del índice de 44 px, más separados que en la maqueta.
  - Dependencia `fast-check` también en la web, solo para pruebas.
- Límites conocidos:
  - En escritorio, antes de hidratar y sin JavaScript, las notas salen bajo sus líneas; después pasan al margen.
  - Con muchas notas apiladas, las líneas de unión cruzan alguna llave.
  - Con notas anidadas, el orden que se ve no es el del tabulador (R9).
- Sin comprobar: Firefox, lector de pantalla real, móvil real y alto contraste real de Windows. `global-error.tsx` no está en las pruebas automáticas; el `probador` lo provocó a mano en una copia y salió bien.
- Vigilar: «never repeats a nonce…» (`server.spec.ts`) falló una vez con `ECONNREFUSED` (abre 300 conexiones a la vez) y pasó al repetirla.
- Pendiente:
  - Resuelto en la 1.8: `Progress` y el resto de piezas ya están. El nombre de archivo del progreso va con `translate="no"`.
  - Resuelto en la 1.8: `/muestras` usa textos de `es.lab`; al borrar `es.lab`, hay que moverlos.
  - Resuelto en la 1.10: borrar `/muestras`.
  - Resuelto en la 1.10, pintando por tramos: montar 10.000 líneas tarda 1,6 s en el portátil (medido antes de corregir el repintado, que no cambia el montaje).
  - 1.10: a 900 px con índice, el código enseña unos 34 caracteres.
  - 4.3: `CodeNote` admite un rango y una afirmación de `PLAN.md` 6.4, hasta cuatro. Decidirlo antes.

### 1.5 Endpoints, cobertura y secretos (2026-12-24)
- Rama: `tarea/1.5-endpoints-cobertura-y-secretos`.
- Especificación: `docs/specs/fase-1/1.5-endpoints-cobertura-y-secretos.md`, programada sin aprobar, con su permiso, y aprobada por Unai el 2026-12-25.
- Hecho: endpoints de Express, Fastify, NestJS y Next (`adapters/typescript/endpoints` y `linking/routes.ts`), `measureCoverage`, `redactSecrets`, `redactSymbol` y `redactDoc`, y `fixtures/projects/ts-api`. Detalle en `docs/arquitectura.md`.
- Comprobado: 1.965 pruebas en el motor (antes 1.625) y 142 en web. `pnpm verify` en verde en Windows (sus cinco pasos, con Playwright a 2 workers), con 283 E2E pasados y 14 saltados. CI de GitHub en verde en el pull request 12.
- Medida a mano, sin sobrar ni faltar endpoints: Navaja 0 (su API es FastAPI), StepScope 0 y finance-web 6.
- Hallazgos corregidos, en una ronda:
  - Grave: un `.env` con BOM o con signos en el valor no se tapaba.
  - Grave: un nombre de 400.000 caracteres repetido en mil rutas daba 381 MB o hacía lanzar a la extracción.
  - Medio: no se tapaban cadenas de conexión, YAML entre comillas, un valor en otra línea o de respaldo, ni un parámetro desestructurado con secreto.
  - Medio: un prefijo desconocido se daba como `exact`.
  - Medio: un parámetro se confundía con el enrutador que crea la función.
  - Medio: fallos con `apps/app/app/api` y con `require("./u").router`.
  - Medio: el enlazador no podía montar algo sin import.
- Límites conocidos: los del final de la especificación.
- Pendiente:
  - Resuelto en la 1.6: pasar al enlazador los archivos de prueba sin endpoints, montajes, enrutadores ni constantes.
  - Resuelto en la 1.6: aplicar `redactSymbol` y `redactDoc`, y tapar también rutas y diagnósticos.
  - Resuelto en la 1.6: el aviso `limit-reached` `endpoints` sale del archivo y del enlazador; no duplicarlo.
  - Resuelto en la 1.8: `limit-reached` con `params.limit` `endpoints` necesita texto.
  - Resuelto en la 3.2 (`RawMount.replaces`): el prefijo de `register_blueprint` de Flask sustituye al del `Blueprint`, y `RawMount` no sabe decirlo.
  - Resuelto en la 3.4: los montajes de C# llevan prefijo, porque el enlazador busca nombres sin import.
  - Resuelto en la 3.6: se tapan `docker run -e`, las cabeceras de `curl`, `?api_key=` y `Authorization: Basic`.

### 1.6 Referencia y Markdown (2026-12-24)
- Rama: `tarea/1.6-referencia-y-markdown`.
- Especificación: `docs/specs/fase-1/1.6-referencia-y-markdown.md`, programada sin aprobar, con su permiso, y aprobada por Unai el 2026-12-25.
- Hecho: `analyzeProject`, `buildReference` y `exportProject` (Markdown en un `.zip`), y las claves escondidas antes de analizar. Añadida `fflate` 0.8.4, solo en `generators/export`. Detalle en `docs/arquitectura.md`.
- Comprobado: 2.055 pruebas en el motor (antes 1.965) y 142 en web. `pnpm verify` en verde en Windows (sus cinco pasos, con Playwright a 2 workers), con 283 E2E pasados y 14 saltados. CI de GitHub en verde en el pull request 13.
- Medida en Node, en el portátil: con 1.000 archivos generados y 8 MB, 3,5 s analizar y 0,9 s exportar. StepScope, 0,5 s en total. Este repositorio, 0,8 s, con 267 páginas y 5.375 enlaces, ninguno roto.
- Hallazgos corregidos, en una ronda:
  - Grave: los textos se recortaban antes de taparse, y una clave a caballo del corte salía casi entera.
  - Medio: no se tapaba el cuerpo de una PEM en un comentario.
  - Medio: fallaban los enlaces a una función `$`.
- Límite conocido: el del final de la especificación.
- Sin comprobar: el Markdown pintado en GitHub o VS Code, el rendimiento en el navegador y extraer el zip a mano.
- Pendiente:
  - Resuelto en la 1.8: si `hash` u `onProgress` rechazan, `analyzeProject` rechaza; hay que capturarlo.
  - Resuelto en la 1.8: `limit-reached` con `params.limit` `total-time` necesita texto, y `secret-redacted` también.
  - Resuelto en la 1.10: `buildReference` da los datos de la pantalla.
  - Resuelto en la 1.12: `e2e/bundle.spec.ts` comprueba que `fflate` no llega a la portada.
  - Resuelto en la 2.1: rellenar `facts`.
  - Resuelto en la 2.6: rellenar `entities`.

### 1.8 Subir, revisar y analizar (2026-12-24)
- Rama: `tarea/1.8-subir-revisar-y-analizar`.
- Especificación: `docs/specs/fase-1/1.8-subir-revisar-y-analizar.md`, programada sin aprobar, con su permiso, y aprobada por Unai el 2026-12-25.
- Hecho: entrada en `/`, revisión, análisis y resumen en `/proyecto`; la web sobre el protocolo del motor, con lectura adelantada; ejemplo (`fixtures/projects/sample` y `scripts/pack-sample.mjs`); capturas en `docs/capturas/1.8/`. Borrados `/laboratorio` y el protocolo propio del worker. Detalle en `docs/arquitectura.md`.
- Comprobado: 2064 pruebas en el motor y 146 en web. `pnpm verify` en verde en Windows (sus cinco pasos, con Playwright a 2 workers), con 433 E2E pasados y 35 saltados. Dos E2E de WebKit eran intermitentes: uno destapó que el título cogía el foco tarde (corregido) y el otro era de la prueba. CI de GitHub en verde en el pull request 14.
- Medidas en Chromium, en el portátil, en `docs/pruebas/tree-sitter-en-worker.md`: 1.000 archivos en 5 s (17 s sin adelantar lecturas) y 3,6 s en caliente; JavaScript inicial de `/`, 171 kB.
- Hallazgos corregidos, en una ronda:
  - Grave: el botón Atrás dejaba la portada con la dirección del resumen (Next ignora las entradas creadas con `location.hash`).
  - Medio: un archivo ilegible desaparecía sin aviso.
  - Medio: pruebas perdidas del supervisor.
  - Leves de foco y avisos.
  - Una prueba intermitente del motor (R21 de la 1.6) era un fallo de la prueba, no del saneado; corregida y repetida con 60.000 casos.
- Sin comprobar: Safari y móviles reales, lector de pantalla, selector de carpetas y arrastre reales (simulados) y build de Vercel.
- Pendiente:
  - Con un fragmento escrito a mano, salir a la portada y volver con Atrás sigue pintando la portada.
  - Un archivo ilegible sale como «0 B» en la revisión y se anota al analizar.
  - Cancelar un segundo análisis pierde el resumen anterior.
  - Si se cambia el archivo de `scratch/` del ejemplo, hace falta `git add -f`.
  - 1.10 o 1.11: recibir un resultado grande (600 archivos, 17 MB) ocupa el hilo principal unos 0,7 s.

### 1.9 Repositorios de GitHub (2026-12-24)
- Rama: `tarea/1.9-repositorios-de-github`.
- Especificación: `docs/specs/fase-1/1.9-repositorios-de-github.md`, programada sin aprobar, con su permiso, y aprobada por Unai el 2026-12-25.
- Hecho: campo de repositorio y rama en la portada, `POST /api/repo` (con `server/outbound.ts` y un límite por IP), `/api/repo` fuera del proxy, E2E sin salida a la red y capturas en `docs/capturas/1.9/`. Detalle en `docs/arquitectura.md`.
- Comprobado: 340 pruebas en web (antes 146) y 2.064 en el motor. `pnpm verify` en verde en Windows (sus cinco pasos, con Playwright a 2 workers), con 504 E2E pasados y 57 saltados. CI de GitHub en verde en el pull request 15.
- A mano, con el build local, antes y después de las correcciones: `jonschlinkert/is-odd`, 200 y 7 kB en 0,4 s. Antes de ellas, un repositorio que no existe, 404.
- Hallazgos corregidos, en una ronda, ninguno grave:
  - Medio: el proxy de Next guardaba hasta 10 MB del cuerpo antes de la ruta.
  - Medio: se rechazaban direcciones de carpeta válidas.
  - Medio: los E2E podían salir a la red.
  - Medio: el error de una descarga se perdía al cambiar de pantalla.
  - Leves: un cuerpo que no llega, `Retry-After` y la purga de IP.
- Límites conocidos:
  - `/api/repo/` (con barra final) da un 308 de Next sin CSP.
  - Un repositorio renombrado puede dar «GitHub no ha respondido bien» (sin comprobar).
- Para Unai: `Solerito/glosa` es privado, así que Glosa no puede abrirse a sí misma hasta que sea público.
- Pendiente:
  - 1.12: lo de «Por comprobar en Vercel», al final de la especificación. Hecho en R17, salvo si el panel de Vercel enseña la dirección pedida a GitHub.
  - Resuelto en la 1.12: `apps/web/vercel.json` lleva `supportsCancellation`. Funciona en Vercel (R17).

### 1.10 Referencia y ficha de función (2026-12-24)
- Rama: `tarea/1.10-referencia-y-ficha`.
- Especificación: `docs/specs/fase-1/1.10-referencia-y-ficha.md`, programada sin aprobar, con su permiso, y aprobada por Unai el 2026-12-25.
- Hecho: referencia y ficha en `/proyecto#vista=referencia`, que se abre al terminar un análisis; resaltado en el motor (`createHighlighter`) y en el worker; código por tramos; capturas en `docs/capturas/1.10/`. Borrados `/muestras` y `e2e/samples.spec.ts`. Detalle en `docs/arquitectura.md`.
- Comprobado: 2.109 pruebas en el motor (antes 2.064) y 369 en web (antes 340). `pnpm verify` en verde en Windows (sus cinco pasos, con Playwright a 2 workers), con 531 E2E pasados y 72 saltados.
- CI: falló una vez en el pull request 16, porque la prueba de 600 archivos pasó de los 30 s generales en una máquina más lenta. Se le dio su propio tope (commit e665c83). La nueva CI pasó en verde.
- Medidas en el portátil:
  - 10.000 líneas: peor fotograma de 35 a 65 ms.
  - `buildReference` con 5.000 módulos y 35.000 símbolos: 58 ms.
  - Con 240.000 símbolos, la página se para unos 180 ms al abrir la referencia.
  - Resaltar 10.000 líneas densas: 1 s en el worker.
- Hallazgos corregidos, en una ronda:
  - Grave: con sobrecargas, la ficha enseñaba complejidad y errores de una firma sin cuerpo.
  - Grave: un módulo fallido no decía su motivo.
  - Medio: textos que afirmaban de más (endpoint dudoso, «Nadie la llama», constructores).
  - Medio: `@throws` ocultaba errores vistos.
  - Medio: faltaba «Tipo no escrito».
  - Medio: enlace repetido a una línea.
  - Medio: foco tras el último «Ver más».
- Decisión por revisar: la frase de `PLAN.md` 5.2 «Nadie la llama en este proyecto» se cambió por «No se ha visto ninguna llamada en este proyecto», porque el motor no ve una función pasada como valor. Las demás, al final de la especificación.
- Sin comprobar: lector de pantalla, móviles y Safari reales, y Vercel.
- Pendiente:
  - 1.11: los enlaces a GitHub de un proyecto guardado pueden no coincidir en líneas.
  - Sin tarea: mover `buildReference` al worker si molesta.
  - Sin tarea: la página general de error ya no tiene E2E.
  - Sin tarea: un archivo que cuelgue el resaltado reinicia el worker en cada visita, y el primero tarda 35 s en cortarse.

### 1.11 Buscador, cobertura y guardado (2026-12-24)
- Rama: `tarea/1.11-buscador-cobertura-y-guardado`.
- Especificación: `docs/specs/fase-1/1.11-buscador-cobertura-y-guardado.md`, programada sin aprobar, con su permiso, y aprobada por Unai el 2026-12-25 con sus cambios.
- Hecho: buscador, vista `#vista=cobertura` y guardado en IndexedDB con la lista en la portada; capturas en `docs/capturas/1.11/`. Añadida `idb` 8.0.4, solo en la web. Detalle en `docs/arquitectura.md`.
- Comprobado: los cinco pasos de `pnpm verify` en verde en Windows: 2.109 pruebas del motor, 415 de la web y 583 E2E (86 saltados).
- CI: falló en el pull request 17. Los E2E no cabían en 15 minutos (ahora, 25) y una pulsación del buscador llegó a 105 ms. Se cambió `minisearch` por un índice propio. La nueva CI está pendiente.
- Tras las correcciones no hubo segunda pasada de `probador` ni de `guardian`.
- Medidas:
  - JavaScript inicial de la portada: 162 kB.
  - Con 20.000 símbolos, preparar el índice tarda unos 0,8 s en Node, con pausas de 27 ms como mucho. La peor pulsación, de 17 a 19 ms en Chromium; con `minisearch`, 111.
  - Guardar 120.000 símbolos para la página 0,4 s. Con 240.000 cerraba la pestaña: por encima de 150.000 símbolos y relaciones no se guarda y se avisa.
- Hallazgos de la ronda, ninguno grave:
  - Medio: un guardado que fallaba a medias dejaba una ficha sin proyecto.
  - Medio: una descarga fallida podía dejar «Guardando…» o «Abriendo…» para siempre.
  - Medio: borrar un proyecto ilegible no pedía confirmar.
  - Medio: la confirmación robaba el foco.
  - Medio: una fecha dañada tumbaba la portada.
  - Medio: `readFile` no encontraba `readfile`.
- Sin comprobar: lector de pantalla, Safari real, modo privado y falta de espacio reales, y un proyecto real de 50 MB.
- Pendiente:
  - Sin tarea: guardar desde el worker, para no parar la página con proyectos enormes.
  - Sin tarea: abrir un guardado mientras se analiza otro cancela el análisis sin avisar.

### 1.12 Exportar, privacidad y primer despliegue (2026-12-24)
- Rama: `tarea/1.12-exportar-y-privacidad`.
- Especificación: `docs/specs/fase-1/1.12-exportar-privacidad-y-despliegue.md`, aprobada por Unai el 2026-12-24.
- Hecho: exportar en `#vista=exportar`, copiar en Markdown un módulo o una ficha, `/privacidad` con «Borrar todo», uso sin red con un proyecto abierto, tope de JavaScript inicial en CI, `check:headers`, `apps/web/vercel.json`, `docs/despliegue.md` y capturas en `docs/capturas/1.12/`. Detalle en `docs/arquitectura.md`.
- Comprobado: los cinco pasos de `pnpm verify` en verde en Windows (Playwright a 2 workers): 2.160 pruebas del motor, 454 de la web y 712 E2E (146 saltados). CI de GitHub: falló en el pull request 18, solo en una prueba, porque el WebKit de Linux guarda el zip con `_` en lugar de espacios; la prueba lo admite ahora. En el 19 falló otra, de accesibilidad en `/privacidad`, y destapó un fallo real: al salir de la referencia quedaba un `<title>` suelto y la pestaña decía «Proyecto · Glosa» en la portada y a veces en Privacidad. Corregido en `use-page-title.ts`, con su E2E. Los E2E de la CI van ahora en tres trabajos a la vez. Tras las correcciones no hubo segunda pasada de `probador` ni de `guardian`.
- Hallazgos corregidos, en una ronda, ninguno grave:
  - Una frase falsa sobre el proyecto abierto tras borrar.
  - La cuenta de guardados no se actualizaba.
  - El foco se perdía al reintentar.
  - Un doble clic daba dos descargas.
  - Una IP caducada duraba casi 20 minutos.
- Medidas:
  - JavaScript inicial de `/`: 165 kB de 200.
  - Exportar 5.000 módulos y 40.000 símbolos: de 1,1 a 1,2 s en Chromium.
  - Al mandar el modelo al worker, tareas de 140 a 165 ms en el hilo principal.
- Límites conocidos:
  - Una clave en un nombre de archivo sale en el zip.
  - Sin red y con el worker recreado, el código sale sin colores en WebKit.
  - Sin red, «Privacidad» lleva a la página de error de Chromium y se pierde un proyecto sin guardar.
- Sin comprobar: lector de pantalla, Safari y móviles reales, y memoria agotada de verdad.
- Pendiente:
  - Resuelto, R16: desplegada en <https://glosa-liard.vercel.app>, con la regla del cortafuegos.
  - Resuelto, R17: comprobada; detalle en `docs/despliegue.md`. Falló una cosa, ya corregida: un repositorio de más de 40 MB decía «el zip está dañado», porque Vercel cierra como completa la descarga cortada.
  - Proteger `main`: opcional, de Unai.

### 2.1 Hechos del proyecto (2026-12-24)
- Rama: `tarea/2.1-hechos-del-proyecto`.
- Especificación: `docs/specs/fase-2/2.1-hechos-del-proyecto.md`, aprobada por Unai el 2026-12-24, con tres cambios aprobados después. Unai fusionó el pull request 21 el 2026-12-24, con los topes añadidos en R22.
- Hecho: los hechos (`packages/engine/src/analysis/facts`), el cambio de `ProjectFacts` (sin cambiar `MODEL_VERSION`), `smol-toml` 1.9.1 y `yaml` 2.9.1, `fixtures/projects/facts` y dos textos en la web. Además, a petición de Unai, las especificaciones van en una carpeta por fase. Detalle en `docs/arquitectura.md`.
- Comprobado: `pnpm check`, `typecheck`, `test` (2599 pruebas en el motor y 456 en la web), `build` y `e2e` (718 pasan y 146 se saltan) en Windows, con Playwright a 2 workers. La CI, en el pull request.
- Medidas en el portátil: un proyecto normal, 9 ms en frío; el peor manifiesto suelto, unos 150 ms.
- A mano: Navaja, un proyecto privado, StepScope, finance-web y este repositorio; Project-PSWDDS, llamando a `extractFacts`.
- Hallazgos corregidos, en una ronda y un retoque de la sesión principal:
  - Grave: trozos de un valor de `.env.example` salían como nombres de variable.
  - Grave: se atribuía una licencia por una mención.
  - Grave: un `pyproject.toml` hostil de 100 KB colgaba el análisis más de un minuto.
  - Medio: un comentario con `-----BEGIN` escondía las variables siguientes.
  - Medio: la versión de un paquete secundario salía como la del framework.
  - Medio: `curl -su usuario:clave` y `--secret-key` salían sin tapar en los scripts.
- Límites conocidos: los del final de la especificación.
- Pendiente:
  - Sin aprobar: un tope total para muchos manifiestos hostiles a la vez (propuesta de `guardian`; cambia R22).
  - Resuelto en la 2.2: el ejemplo del taller no tiene gestor de paquetes y su instalación queda pendiente.
  - Resuelto en la 2.2: `install` se ejecuta en la carpeta de su origen.
  - Resuelto: los hechos de un proyecto solo de Python se comprobaron en la 3.1, y los de C# tienen prueba con un `.csproj` solo (`test/facts-lists.test.ts`).
  - Sin tarea: las variables que solo están en el código.

### 2.2 Generador de README (2026-12-24)
- Rama: `tarea/2.2-generador-de-readme`.
- Especificación: `docs/specs/fase-2/2.2-generador-de-readme.md`, dada por aprobada por Unai el 2026-12-24. Las decisiones y los cambios posteriores están por revisar en el pull request.
- Hecho: `buildReadme`, `renderReadme`, `mergeReadme` y `renderMerge` (`packages/engine/src/generators/readme`), `generators/markdown.ts` y `model/conventions.ts`. Dependencia nueva del motor: `markdown-it` 15.2.0, ya en `PLAN.md` 3.1. La web no cambia. Detalle en `docs/arquitectura.md`.
- Comprobado: `pnpm check`, `typecheck`, `test` (2994 pruebas en el motor y 456 en la web), `build` y `e2e` (718 pasan y 146 se saltan) en Windows, con Playwright a 2 workers. La CI, en el pull request.
- Medidas en el portátil: generar un proyecto real, de 0,3 a 4 ms; unir 1 MB hostil, 0,5 s como mucho.
- `markdown-it` va en el trozo del motor de la web, que pesa 185 KB comprimido y se carga al necesitar el motor, no con la portada. Lo usará también la vista previa de la 2.3.
- A mano: Navaja, un proyecto privado, StepScope y este repositorio, unidos con lo generado: nada escrito cambia y unir dos veces da lo mismo. Project-PSWDDS no se puede: el análisis da `no-supported-files`.
- Hallazgos corregidos, en dos rondas:
  - Grave: lo añadido caía dentro de un bloque de código escrito a mano. El lector propio de Markdown se cambió por `markdown-it`.
  - Medio: un comentario con una línea en blanco dentro de un `<div>`.
  - Medio: la instalación no avisaba de una parte sin gestor de paquetes.
  - Medio: endpoints de `fixtures` presentados como del proyecto y, después, rutas de verdad escondidas.
  - Medio: servicios que `docker compose up` no levanta.
  - Medio: títulos habituales no reconocidos («MIT License»).
  - Medio: la prueba de R24 usaba como juez el código que probaba.
- Tras la segunda ronda no hubo otra pasada de `probador` ni de `guardian`: lo comprobó la sesión principal con los proyectos reales.
- Límites conocidos: los del final de la especificación.
- Sin comprobar: cómo dibuja GitHub el resultado.
- Pendiente:
  - Resuelto en la 2.3: `buildReadme` da también las secciones que no entran, para poder activarlas. El título sin nombre conocido no lleva origen.
  - Resuelto en la 2.4: avisar antes de `generated` de lo que se pierde (`coveredBy.entryId`).

### 2.3 Editor de README (2026-12-24)
- Rama: `tarea/2.3-editor-de-readme`.
- Especificación: `docs/specs/fase-2/2.3-editor-de-readme.md`, programada sin aprobar, con su permiso, y revisada por Unai el 2026-12-25 con sus cambios.
- Hecho: editor de README en `#vista=readme` (`apps/web/src/features/readme`), `SafeMarkdown`, borradores en IndexedDB (la base pasa a la versión 2, con `drafts`) y capturas en `docs/capturas/2.3/`. Dependencias nuevas de la web, ya en `PLAN.md` 3.1: `markdown-it` 15.2.0 y `dompurify` 3.5.2. El motor no cambia. Detalle en `docs/arquitectura.md`.
- Comprobado: `pnpm check`, `typecheck`, `test` (2994 pruebas en el motor y 484 en la web), `build` y `e2e` (769 pasan y 158 se saltan) en Windows, con Playwright a 2 workers. En la primera pasada de los E2E se cerró un proceso de Playwright (`0xC0000409`) sin fallar ninguna comprobación; esa prueba pasó 30 de 30 y la batería entera, repetida, salió en verde. La CI, en el pull request.
- Medidas: JavaScript inicial de `/`, 167,5 kB.
- A mano, en Brave: mover, editar, vista previa con HTML, enlace e imagen, y volver tras navegar. Sin peticiones externas ni errores en la consola.
- Hallazgos corregidos, en una ronda:
  - Medio (`probador`): quedaba un borrador huérfano al borrar el proyecto en otra pestaña.
  - Medio (`guardian`): una sesión vieja pisaba el borrador nuevo, y se perdía lo no guardado al volver.
  - Leves: el ancla de un título con enlace, los títulos repetidos, un aviso que no se iba, un aviso lejos del campo, el texto de `/privacidad` y orígenes que no se podían abrir.
- Tras la ronda no hubo otra pasada de `probador` ni de `guardian`: lo comprobó la sesión principal.
- Límites conocidos: los del final de la especificación.
- Sin comprobar: lector de pantalla real, alto contraste de Windows y `beforeunload` en Safari real.
- Pendiente:
  - Resuelto en la 2.4: el README existente ya se guarda en `sources`.
  - Resuelto en la 2.4: el borrador pasa a versión 2.

### 2.4 Diferencias con el README existente (2026-12-24)
- Rama: `tarea/2.4-diferencias-con-el-readme`.
- Especificación: `docs/specs/fase-2/2.4-diferencias-con-el-readme.md`, programada sin aprobar, con su permiso, y revisada por Unai el 2026-12-25 con sus cambios.
- Hecho: «Unir con el tuyo» y «Hacer uno nuevo» en el editor, diferencias por líneas, el README en el zip de Exportar, borrador versión 2, textos repartidos por pantalla en `apps/web/src/texts/` y capturas en `docs/capturas/2.4/`. Dependencia nueva de la web, ya en `PLAN.md` 3.1: `diff` 9.0.0. El motor no cambia. Detalle en `docs/arquitectura.md`.
- Comprobado: `pnpm check`, `typecheck`, `test` (2994 pruebas en el motor y 531 en la web), `build` y `e2e` (828 pasan y 174 se saltan) en Windows, con Playwright a 2 workers. La CI, en el pull request.
- CI: falló por una prueba de tiempo (106 ms con un tope de 100). Ahora admite 300 ms solo en la CI.
- Medidas: JavaScript inicial de `/`, 161,8 kB (167,5 en la 2.3). Comparar 6.000 líneas con cambios alternos, unos 60 ms en Chromium.
- A mano, en Brave: con el ejemplo, elegir la generada, el aviso de lo que se pierde, el foco y Exportar. Sin errores en la consola.
- Hallazgos corregidos, en una ronda:
  - Grave (`guardian`): con BOM, el aviso de «La generada» omitía un subtítulo que se perdía.
  - Medio (`guardian`): con más de 20 subtítulos no decía cuántos faltaban.
  - Medio (`guardian`): Exportar no avisaba de una clave en el README.
  - Medio (`guardian`): «Añadir» anunciaba que añadía y no añadía.
  - Medio (`probador`): «Ya se trata en…» seguía saliendo cuando esa parte ya no estaba.
  - Leves: la edición oculta con «La mía», la sección vaciada, una carrera al recargar en Exportar, foco perdido, desborde a 360 px y topes de la comparación.
- Tras la ronda no hubo otra pasada de `probador` ni de `guardian`: sus pruebas pasan y lo comprobó la sesión principal.
- Límites conocidos: los del final de la especificación.
- Sin comprobar: lector de pantalla real y portapapeles real de Windows.
- Pendiente:
  - Pantallas siguientes: cada una con sus textos en su archivo de `apps/web/src/texts/`.

### 2.5 Grafos (2026-12-24)
- Rama: `tarea/2.5-grafos`.
- Especificación: `docs/specs/fase-2/2.5-grafos.md`, programada sin aprobar, con su permiso, y revisada por Unai el 2026-12-25 con sus cambios.
- Hecho: `buildDiagram` y `cyclesOf` (`packages/engine/src/generators/diagrams`): dependencias, clases, llamadas y arquitectura. `DiagramGraph` gana `weight`, `type` y `path`. La web no cambia y todavía no los usa. Detalle en `docs/arquitectura.md`.
- Comprobado: `pnpm check`, `typecheck`, `test` (3121 pruebas en el motor y 531 en la web), `build` y `e2e` (828 pasan y 174 se saltan) en Windows, con Playwright a 2 workers. La CI, en el pull request.
- Medidas con 5.000 módulos, 100.000 símbolos y 150.000 relaciones (tope, 1 s): dependencias de 105 a 134 ms, clases de 55 a 59, llamadas de 480 a 610 y arquitectura de 47 a 51.
- A mano (`probador`, antes de la ronda): las dependencias de StepScope y finance-web contra todos sus imports, sin ninguna de más.
- Hallazgos corregidos, en una ronda:
  - Medio (`guardian`): abrir un grupo grande hacía desaparecer los demás.
  - Medio (`guardian`): un manifiesto sin código dejaba la arquitectura en una caja.
  - Medio (`guardian`): las cajas no decían qué eran.
  - Medio (`guardian`): las sobrecargas cortaban el grafo de llamadas.
  - Leves (`guardian`): ciclos que pasan por pruebas, un archivo de configuración suelto en la raíz, los nombres de lenguaje, y `node:fs` y `fs` como paquetes distintos.
  - Leves (`probador`): desborde de la pila con 200.000 servicios, servicios de Docker que echaban a las partes y rutas de 20.000 caracteres.
- Tras la ronda no hubo otra pasada de `probador` ni de `guardian`. La sesión principal ajustó una propiedad de `probador` al nuevo R8 y la repitió 6.000 veces.
- Sin comprobar: el tiempo dentro del worker y en WebKit.
- Pendiente:
  - Resuelto en la 2.6: la arquitectura ya cuenta las tablas.
  - Resuelto en la 2.7: las etiquetas llegan sin recortar.
  - Resuelto en la 2.7: un grupo cerrado sale en `nodes` y en `groups` con el mismo `id`.
  - 3.2: `externals.ts` quita `node:` del nombre de un paquete, que es una regla de JavaScript dentro de un generador.
  - 1.4: en StepScope salen llamadas `ambiguous` a uno mismo, como `stop` por `this.clock.stop()`.

### 2.6 Entidad-relación (2026-12-25)
- Rama: `tarea/2.6-entidad-relacion`.
- Especificación: `docs/specs/fase-2/2.6-entidad-relacion.md`, programada sin aprobar, con su permiso, y revisada por Unai el 2026-12-25 con sus cambios. Antes de la revisión se amplió: índices únicos, bloques `DO`, `DELIMITER` y migraciones al lado del `.prisma`.
- Hecho: lectura de Prisma y SQL (`packages/engine/src/analysis/schemas`), `entities` en el modelo, diagrama `entities` en `buildDiagram`, `label` en las líneas, diagnóstico `schema-unsupported` y `fixtures/projects/db-basic`. En la web solo cambian textos; todavía no enseña las tablas. Detalle en `docs/arquitectura.md`.
- Comprobado: `pnpm check`, `typecheck`, `test` (3388 pruebas en el motor y 531 en la web), `build` y `e2e` (828 pasan y 174 se saltan) en Windows, con Playwright a 2 workers. La CI, en el pull request.
- Medidas: la peor entrada hostil de 1 MB, 130 ms (tope, 1 s).
- A mano (`implementador-motor`), con un proyecto propio: sus 52 migraciones dan lo mismo que su `schema.prisma`: 24 tablas, 181 campos y 43 claves ajenas, sin diferencias ni avisos. Solo cambian los tipos propios de la base de datos. SQL, 11 ms; Prisma, 5 ms.
- Hallazgos corregidos, en una ronda:
  - Grave (`guardian` y `probador`): la parte «down» dentro del mismo archivo (dbmate, goose, sql-migrate) borraba las tablas sin avisar.
  - Medio: columnas llamadas `owner`, `comment` o `engine` perdidas sin aviso en un `ALTER` con varias.
  - Medio: `CASCADE` dejaba relaciones hacia columnas borradas.
  - Medio: orden de Flyway.
  - Medio (`probador`): los esquemas con nombre de prueba quedaban fuera del diagrama.
  - Medio: los corchetes de `ARRAY[…]` creaban campos falsos.
  - Medio (`guardian`): `EXEC('ALTER TABLE …')` sin aviso.
  - Leves: columnas llamadas `key` o `period`, nombres entre corchetes que empiezan por cifra, tablas temporales, `CASE` en un `DEFAULT`, y un fallo del lector ya no tumba el análisis.
- Tras la ronda no hubo otra pasada de `probador` ni de `guardian`: las 73 pruebas de `probador` pasan sin cambiarlas.
- Límites conocidos: los del final de la especificación.
- Sin comprobar: un proyecto real de decenas de MB de SQL y el tiempo en WebKit.
- Pendiente:
  - Sin tarea: el SQL montado en una variable (`EXEC(@sql)`) no se ve ni se avisa.
  - 2.7 y 2.9: un `.prisma` y un `.sql` en la misma carpeta caen en el mismo grupo del diagrama.
  - Sin tarea: un proyecto solo con SQL sigue dando «no hay archivos que analizar».

### 2.7 Colocación y formatos (2026-12-25)
- Rama: `tarea/2.7-colocacion-y-formatos`.
- Especificación: `docs/specs/fase-2/2.7-colocacion-y-formatos.md`, programada sin aprobar, con su permiso, y revisada por Unai el 2026-12-25 con sus cambios.
- Hecho: `layoutDiagram`, `diagramScene`, `renderSvg`, `renderMermaid` y `fitLabel` (`packages/engine/src/generators/diagrams`), y `sideEffects` en el `package.json` del motor. Dependencias nuevas del motor, ya en `PLAN.md` 3.1: `@dagrejs/dagre` 3.1.5 y, solo para pruebas, `mermaid` 13.0.0. La web no cambia y todavía no los usa. Detalle en `docs/arquitectura.md`.
- Comprobado: `pnpm check`, `typecheck`, `test` (3515 pruebas en el motor y 531 en la web), `build` y `e2e` (828 pasan y 174 se saltan) en Windows, con Playwright a 2 workers. La portada sigue en 161,8 kB de JavaScript. La CI, en el pull request.
- Medidas en el portátil: 150 cajas y 400 líneas al azar, de 0,17 a 0,56 s (tope, 1 s); 22.350 líneas, de 0,8 a 1,3 s, con las que pasan de 1.000 en recto. dagre pesa 17,4 kB con gzip.
- A mano: la sesión principal miró los cinco diagramas del ejemplo; `probador`, los de StepScope y finance-web (como mucho, 62 ms).
- Hallazgos corregidos, en una ronda:
  - Medio (`probador`): un nombre con «direction LR» dentro rompía el Mermaid.
  - Medio (`guardian`): no había aviso por encima de 500 líneas, el tope de las versiones anteriores de Mermaid.
  - Medio (`guardian`): el lienzo de la 2.8 habría tenido que repetir el SVG. De ahí sale `diagramScene`.
  - Leves: leyenda de líneas que no se pintan, emojis que se salían de la caja, cajas iguales a la vista, y dos jueces de prueba que copiaban el código o miraban poco.
- Tras la ronda no hubo otra pasada de `probador` ni de `guardian`: las 31 pruebas de `probador` pasan sin cambiarlas.
- Límites conocidos: los del final de la especificación. No cumple R6 en una forma rebuscada: una cadena de 150 cajas con 850 saltos largos tardó de 7 a 21 s según la medición, y con 250, de 1,4 a 4,6 s.
- Sin comprobar: cómo pinta GitHub el Mermaid (no se sabe qué versión usa), el SVG en Brave y las letras de Linux y macOS.
- Pendiente:
  - Resuelto en la 2.8: contestar `layout-timeout` desde el worker (R6 y R7).
  - Resuelto en la 2.8: recortar cada caja como el SVG.
  - Resuelto en la 2.8: vigilar que dagre no entre en el JavaScript inicial de `/`.
  - Resuelto en la 2.9: un diagrama puede medir 29.000 px de ancho; el PNG baja de tamaño.

### 2.8 Lienzo (2026-12-25)
- Rama: `tarea/2.8-lienzo`.
- Especificación: `docs/specs/fase-2/2.8-lienzo.md`, programada sin aprobar, con su permiso, y revisada por Unai el 2026-12-25 con sus cambios.
- Hecho: lienzo y tabla del diagrama de dependencias en `#vista=diagramas` (`apps/web/src/features/diagrams`), colocación en un worker propio y capturas en `docs/capturas/2.8/`. Arreglado en `navigation/fragment.ts` el número de cada entrada del historial tras recargar. El motor no cambia. Detalle en `docs/arquitectura.md`.
- Comprobado: `pnpm check`, `typecheck`, `test` (3515 pruebas en el motor y 599 en la web), `build` y `e2e` (881 pasan y 220 se saltan) en Windows, con Playwright a 2 workers. Portada: 162,3 kB de JavaScript (tope, 200). La CI, en el pull request.
- Medidas: mover y ampliar con 150 cajas y 400 líneas, 25,8 ms el peor paso (tope, 50). Preparar el grafo de dependencias de 5.000 módulos, 50 ms en Node. JavaScript inicial de `/`, 162,3 kB. Contraste de lo atenuado, 6,48 como poco.
- A mano, en Brave (sesión principal): con el ejemplo y con este repositorio (285 módulos: 140 cajas y 145 ocultas), destacar, ampliar, arrastrar, teclado, abrir una caja y volver. Sin errores en la consola. La rueda se comprobó con Chromium, porque la extensión no la simula.
- Hallazgos corregidos, en una ronda:
  - Medio (`probador`): tras recargar, «Atrás» perdía sitio, tamaño y caja, también en otras pantallas.
  - Medio (`probador`): la caja con foco podía quedar bajo el borde de la ventana.
  - Medio (`probador`): sin red no se podía volver a dibujar tras cancelar, aunque resultó cosa de la prueba, que apaga la caché.
  - Medio (`guardian`): la tabla no decía la carpeta.
  - Medio (`guardian`): el lienzo no aguantaba un cambio de grafo.
  - Medio (sesión principal, en Brave): texto ilegible al 47 %, móvil medio vacío y ayuda que hablaba de teclas en el móvil.
  - Leves: foco en el segundo «Atrás», leyenda filtrada por un texto del motor, botones donde tocaba enlaces y oyentes que frenaban el desplazamiento.
- Tras la ronda no hubo otra pasada de `probador` ni de `guardian`. En las pruebas de `probador` y `guardian` solo cambió `button` por `link`, por pasar la tabla a enlaces.
- Límites conocidos: hasta la 2.9 solo sale el diagrama de dependencias, y abrir o cerrar un grupo avisa de que no está disponible.
- Sin comprobar: un móvil real, el pellizco en Safari, un lector de pantalla y el alto contraste de Windows reales, y un proyecto guardado con una versión anterior.
- Pendiente:
  - Resuelto en la 2.9: abrir y cerrar grupos.
  - Resuelto en la 2.9: recordar un diagrama por petición y no uno por proyecto.
  - 1.4 (motor): un `import` con comillas escapadas en la ruta no da línea.

### 2.9 Pantalla de diagramas (2026-12-25)
- Rama: `tarea/2.9-pantalla-de-diagramas`.
- Especificación: `docs/specs/fase-2/2.9-pantalla-de-diagramas.md`, programada sin aprobar, con su permiso, y revisada por Unai el 2026-12-25 con sus cambios.
- Hecho: los cinco diagramas en `#vista=diagramas`, con filtros, grupos, ciclos, función de partida y descarga en SVG, PNG y Mermaid; «Ver sus llamadas en un diagrama» en la ficha; grafo de los proyectos grandes en el worker de colocación; capturas en `docs/capturas/2.9/`. El motor no cambia. Cierra la fase 2. Detalle en `docs/arquitectura.md`.
- Comprobado: `pnpm check`, `typecheck`, `test` (3515 pruebas en el motor y 681 en la web), `build` y `e2e` (924 pasan y 240 se saltan) en Windows, con Playwright a 2 workers. Portada: 163,9 kB de JavaScript (tope, 200). La CI, en el pull request.
- Medidas en Chromium, con 5.000 módulos y 30.000 funciones, sin ninguna tarea de más de 50 ms: dependencias, 259 ms en total; clases, 76; arquitectura, 60; llamadas, 866 la lista de funciones y 137 el diagrama. Portada: 163,9 kB de JavaScript.
- A mano, en Brave (sesión principal), con este repositorio (285 módulos): los cinco tipos, elegir un ciclo, carpeta y función, y volver. Sin errores en la consola. Las descargas y copiar Mermaid no se probaron a mano: solo con los E2E. StepScope y finance-web, tampoco se probaron.
- Hallazgos corregidos, en una ronda:
  - Grave (`guardian`): con una carpeta elegida, la pantalla decía «No hay ciclos» y «ningún archivo importa otro» cuando solo había mirado esa carpeta.
  - Medio (`guardian`): otros textos de vacío falsos.
  - Medio (`guardian`): el foco se perdía al elegir función.
  - Medio (`guardian`): el PNG podía ignorar en silencio partes del SVG.
  - Medio (`guardian`): el recorte del modelo no tenía prueba suficiente.
  - Medio (`guardian`): se retenía memoria del proyecto anterior.
  - Medio (`probador`): desplazamiento lateral a 360 px con la letra al 200 %.
  - De la sesión principal, en Brave y en las capturas: filtros plegados en móvil, ciclo elegido centrado, función de partida señalada y el texto del sentido.
- Tras la ronda no hubo otra pasada de `probador` ni de `guardian`. En las pruebas de `probador` se quitó una regla de axe desactivada y se añadió abrir los filtros, que ahora empiezan plegados en móvil.
- Sin comprobar: Safari de iOS real (el lienzo vacío solo está simulado), un móvil y un lector de pantalla reales, el alto contraste de Windows y un proyecto guardado antes de la 2.6 en el navegador.
- Pendiente:
  - Sin tarea (motor): el SVG, el PNG y el Mermaid salen sin la marca de la función de partida.
  - Sin tarea: `file-name.ts` repite reglas de `zipName` porque el motor no lo exporta.
  - Sin tarea (motor): el diagrama enseña dos ciclos de imports del propio motor: `adapters/registry` con `adapters/typescript`, y otro dentro de `adapters/typescript`.

### 3.1 Python: símbolos (2026-12-25)
- Rama: `tarea/3.1-python-simbolos`.
- Especificación: `docs/specs/fase-3/3.1-python-simbolos.md`, programada sin aprobar, con su permiso, y revisada por Unai el 2026-12-25 con sus cambios.
- Hecho: adaptador de Python (`packages/engine/src/adapters/python`) con símbolos, docstrings y exportados; lo común en `adapters/shared`; tapado de claves al estilo de Python; una llamada solo se une a métodos de su lenguaje; `fixtures/projects/py-basic` y los archivos de Python de `fixtures/broken`. En la exportación cambia cómo salen los parámetros de resto, y la web enseña los parámetros del comentario de una clase. Abre la fase 3. Detalle en `docs/arquitectura.md`.
- Comprobado: `pnpm check`, `typecheck`, `test` (3933 pruebas en el motor y 684 en la web), `build` y `e2e` (924 pasan y 240 se saltan) en Windows, con Playwright a 2 workers. Portada: 163,9 kB de JavaScript (tope, 200). La CI, en el pull request.
- A mano, solo leyendo: Navaja, 79 archivos `.py`, 2.044 símbolos, 0,94 s el análisis completo; un proyecto privado, 98 archivos, 2.018 símbolos, 0,60 s. Ningún error de sintaxis. La extracción de 505 archivos de TypeScript y JavaScript es idéntica a la de antes.
- A mano, en Brave, con `pallets/itsdangerous`, solo de Python: referencia, buscador, README con lenguaje, versión, instalación y herramientas, y diagramas. Sin errores en la consola.
- Hallazgos corregidos, en una ronda:
  - Grave (`guardian`): claves al estilo de Python sin tapar en firmas y decoradores.
  - Medio (`guardian`): el docstring de módulo perdía secciones y tipos.
  - Medio (`guardian`): los parámetros de resto se exportaban con sintaxis de TypeScript.
  - Medio (`guardian`): la web no enseñaba entero el comentario de las clases.
  - Medio (`probador`): la `\` de fin de línea se tomaba por un parámetro.
  - Medio (`probador`): se inventaba un tipo (`Union[dict`).
  - Medio (`probador`): se perdían valores por defecto en docstrings.
- Tras la ronda no hubo otra pasada de `probador` ni de `guardian`.
- Un aviso de `probador` (128 KB en 48 s) era cosa de las pruebas, que paran el reloj. Con reloj real corta a los 2 s, y ahora hay una prueba.
- Límites conocidos: los de la especificación.
- Sin comprobar: los símbolos de los proyectos reales uno a uno (solo recuentos).
- Pendiente:
  - Resuelto en la 3.2: imports, llamadas, herencia y endpoints.
  - Resuelto en la 3.2: hasta entonces, la web decía «No importa nada» y «Ningún archivo importa otro» en Python, y no era cierto.
  - Resuelto en la 3.5: los textos de la web decían que solo se admitían TypeScript y JavaScript; las marcas de Sphinx (`:class:`) se veían en crudo; el buscador ponía el campo `Serializer.signer` antes que la clase `Signer`.
  - Sin tarea (motor): 1 MB de `b<c<c<…` en un `.ts` tumba la gramática (`crashed`).
  - Resuelto en la 3.6 para listas y funciones. Límites que quedan, en `docs/arquitectura.md`, «Secretos».

### 3.2 Python: relaciones y endpoints (2026-12-25)
- Rama: `tarea/3.2-python-relaciones`.
- Especificación: `docs/specs/fase-3/3.2-python-relaciones-y-endpoints.md`, programada sin aprobar, con su permiso, y revisada por Unai el 2026-12-25 con sus cambios.
- Hecho: en el adaptador de Python, imports, llamadas, tipos escritos, herencia y endpoints de FastAPI, Flask y Django; campos opcionales nuevos en el contrato y en `linking/`; `adapters/shared/route-path.ts`; `fixtures/projects/py-api` y `py-workspace`. Detalle en `docs/arquitectura.md`.
- Comprobado: `pnpm check`, `typecheck`, `test` (4286 pruebas en el motor y 684 en la web), `build` y `e2e` (924 pasan y 240 se saltan) en Windows, con Playwright a 2 workers. Portada: 163,9 kB de JavaScript (tope, 200). La CI, en el pull request.
- A mano, solo leyendo:
  - Navaja: 2.363 llamadas e instancias seguras, 5 rutas y ningún import sin resolver.
  - Un proyecto privado: 1.252 llamadas e instancias seguras (771 antes de la ronda), 43 rutas, todas con quien las atiende, y 9 imports sin resolver (158 antes).
  - Una muestra de 30 llamadas seguras, mirada antes de la ronda: las 30, ciertas.
  - TypeScript y JavaScript: el modelo de este repositorio, idéntico al de antes.
- Hallazgos corregidos, en una ronda, ninguno grave:
  - Medio (`guardian`): `GET` inventado en vistas de clase de Flask.
  - Medio (`guardian`): `require_GET` contado sin decorar.
  - Medio (`guardian`): `**opciones` ignoradas.
  - Medio (`guardian`): bases desconocidas que se saltaban.
  - Medio (`guardian`): clases integradas atribuidas a un paquete por `import *`.
  - Medio (`guardian`): coste cuadrático con miles de imports.
  - Medio (`probador`, 27 pruebas en rojo): nombres tapados o reasignados que se daban por seguros (`super(B, self)`, base anidada, `self.handler`, `Repo` local, constantes de ruta) y métodos ilegibles sin marcar.
  - De la sesión principal, tras los proyectos reales: paquetes propios en otra carpeta, `alembic/` y rutas sin decorador.
- Tras la ronda no hubo otra pasada de `probador` ni de `guardian`.
- Límites conocidos:
  - `app = Middleware(app)` deja las rutas de `app` sin confirmar.
  - El texto de una ruta se corta a 60 caracteres. Con usuario y contraseña, el corte puede dejar ver el principio del usuario.
- A mano, en Brave, con `miguelgrinberg/flasky`, público y con Flask: sus rutas salen con el prefijo de cada blueprint y quien las atiende, y el diagrama enseña sus dependencias y su ciclo. No se han contrastado una a una con el código. Sin errores en la consola.
- Sin comprobar: Django en un proyecto real.

### 3.3 C#: símbolos (2026-12-25)
- Rama: `tarea/3.3-csharp-simbolos`.
- Especificación: `docs/specs/fase-3/3.3-csharp-simbolos.md`, programada sin aprobar, con su permiso, y revisada por Unai el 2026-12-25 con sus cambios.
- Hecho: adaptador de C# (`packages/engine/src/adapters/csharp`) con símbolos y comentarios XML; preparación opcional del texto antes de analizar (`PreparesSource`) para leer las ramas de `#if`; `adapters/shared/strip.ts`; archivos generados fuera del análisis; reglas de claves de C#, solo para adaptadores con `extendedSecrets`; `fixtures/projects/cs-basic` y los archivos de C# de `fixtures/broken`. Detalle en `docs/arquitectura.md`.
- Comprobado: `pnpm check`, `typecheck`, `test` (4635 pruebas en el motor y 684 en la web), `build` y `e2e` (930 pasan y 240 se saltan) en Windows, con Playwright a 2 workers. Portada: 163,9 kB de JavaScript (tope, 200). La CI, en el pull request.
- A mano, solo leyendo, con dos proyectos reales en C#: 190 archivos y 1.375 símbolos en 388 ms; 75 archivos y 476 símbolos en 175 ms. Sin errores de sintaxis. Tipos y métodos cuadran con la búsqueda en el código. Ninguno usa `#if`.
- TypeScript, JavaScript y Python: el análisis de este repositorio, idéntico al de antes.
- Hallazgos corregidos, en una ronda (`probador` dejó 29 pruebas, 19 en rojo al principio):
  - Grave (`guardian`): `@""""` se tomaba por una cadena en bruto y se perdía código tras un `#if`.
  - Medio: una regla nueva de claves tapaba código normal en todos los lenguajes.
  - Medio: las pruebas esquivaban las entradas de 1 MB que tumban la gramática.
  - Medio: se juntaban ramas de `#if` que no se debían juntar y el archivo quedaba sin símbolos.
  - Medio: un `<example>` dentro de `<remarks>` desaparecía.
  - Medio: una clave en un atributo con cadena en bruto no se tapaba.
- Tras la ronda no hubo otra pasada de `probador` ni de `guardian`.
- Límites conocidos:
  - Las ramas de `#if` que no se juntan no dan aviso.
  - Dos entradas de 1 MB tumban la gramática y otra agota el tiempo.
  - Las claves partidas (`"a" + "clave"`) no se tapaban. Resuelto en la 3.6.
  - En TypeScript, JavaScript y Python siguen los falsos positivos que ya había (`"password=\""+x`).
- A mano, en Brave, con `ardalis/GuardClauses`, público: clases, firmas y comentarios XML con sus referencias bien leídos. Hasta la 3.4 dice «No importa nada». Sin errores en la consola.
- Sin comprobar: `#if` en un proyecto real, y que el worker de la web siga con el resto tras un archivo de C# que tumba la gramática (comprobado solo en el motor).
- Pendiente:
  - Resuelto en la 3.4: `using`, llamadas, herencia y endpoints, y juntar las partes de un `partial`.
  - Resuelto en la 3.5: el README de un proyecto solo de C# decía que había buscado scripts en `package.json`.

### 3.4 C#: relaciones y endpoints (2026-12-25)
- Rama: `tarea/3.4-csharp-relaciones`.
- Especificación: `docs/specs/fase-3/3.4-csharp-relaciones-y-endpoints.md`, programada sin aprobar, con su permiso, y revisada por Unai el 2026-12-25 con sus cambios.
- Hecho: en el adaptador de C#, `using`, `global using` y alias, paquetes del `.csproj`, llamadas, herencia y endpoints de controladores y Minimal APIs; `scoped` en el contrato, con `linking/scoped.ts` y `scoped-routes.ts`; las carpetas como `Api.Tests/` pasan a ser de prueba en todos los lenguajes; `fixtures/projects/cs-workspace` y `cs-api`. Detalle en `docs/arquitectura.md`.
- Comprobado: `pnpm check`, `typecheck`, `test` (4873 pruebas en el motor y 684 en la web), `build` y `e2e` (930 pasan y 240 se saltan) en Windows, con Playwright a 2 workers. Portada: 163,9 kB de JavaScript (tope, 200). La CI, en el pull request.
- A mano, solo leyendo, con dos proyectos reales en C#:
  - El primero: 495 ms, 514 llamadas y herencias seguras, 45 probables y 77 ambiguas, y 67 rutas que coinciden con su código.
  - El segundo: 138 ms, 312 seguras, 6 probables y 0 ambiguas, sin rutas.
  - 40 de las seguras, miradas a mano: ninguna mal.
- Hallazgos corregidos, en dos rondas:
  - Primera, graves (`guardian`): se publicaban rutas de archivos de prueba, se perdía `Clase.F()`, una clase propia `Route` daba rutas falsas y había un coste cuadrático.
  - Primera (`probador`, 19 pruebas en rojo): rutas que no existen por `[NonController]`, `[NonAction]`, `ToString` y constantes tapadas.
  - Segunda (10 pruebas en rojo): coste exponencial con tuplas anidadas; rutas anuladas con `[NonAction]` que salían al sustituir un método de una base genérica; un alias de `using` mal resuelto; y `nameof` de una propiedad que unía archivos.
- Las correcciones de la segunda ronda no tuvieron una tercera revisión.
- Límites conocidos, además de los de «Cambios tras aprobarla» de la especificación:
  - `inheritAll` con 3.000 bases por 3.000 niveles tarda 4,2 s.
  - Usar un método de extensión no une los archivos en el diagrama de dependencias: solo cuentan los tipos nombrados (R3).
  - Un tipo con 16.300 niveles de `[]` hace fallar ese archivo.
- A mano, en Brave, con `davidfowl/TodoApi`, público y con Minimal APIs: sus once rutas con `MapGet`, `MapPost`, `MapPut` y `MapDelete`, contrastadas con el código, y el diagrama de dependencias. Sin errores en la consola.
- La CI falló en WebKit por las pruebas, no por la web: `networkidle` responde al momento si la red ya estuvo quieta, y se cortaba la red con descargas en marcha. Ahora esperan con `settled` (`apps/web/e2e/fixtures.ts`).
- Sin comprobar: los archivos que tumban la gramática, en el navegador; el comportamiento esperado de ASP.NET, contra un .NET en marcha.
- Pendiente:
  - Resuelto en la 3.5: la web con los cuatro lenguajes.

### 3.5 Lenguajes en la web (2026-12-25)
- Rama: `tarea/3.5-lenguajes-en-la-web`.
- Especificación: `docs/specs/fase-3/3.5-lenguajes-en-la-web.md`, aprobada el 2026-12-25. «Cambios tras aprobarla», revisados por Unai ese día.
- Hecho:
  - El ejemplo suma un servicio en Python con FastAPI (`services/estimates`) y otro en C# con Minimal API (`services/notices`). El zip lleva 35 archivos (34 analizados y 1 ignorado) y pesa 18,7 kB: 156 símbolos, 16 endpoints y 5 entidades.
  - Marcas de Sphinx, reintento de las gramáticas que llegan mal, aviso cuando no se ha podido leer el código, README sin manifiesto de scripts y dos pruebas de arquitectura nuevas.
  - En la web, los textos nombran los cuatro lenguajes y el buscador pone el nombre entero antes que el que solo acaba así. Capturas en `docs/capturas/3.5/`.
  - Detalle en `docs/arquitectura.md`.
- Comprobado: `pnpm check`, `typecheck`, `test` (5032 pruebas en el motor y 700 en la web), `build` y `e2e` (979 pasan y 260 se saltan) en Windows, con Playwright a 2 workers. La portada sigue por debajo de 200 kB de JavaScript. La CI, en el pull request.
- A mano, en Brave: el ejemplo, un proyecto público de Python (`pallets/click`) y otro de C# (`ardalis/Specification`, 1.942 símbolos), sin errores en la consola. Ahí se vio que el código entre acentos dobles, el normal en Python, se pintaba con acentos sueltos y a veces unía dos trozos: corregido en `comment.ts`, con prueba. El ejemplo se abre y se analiza en 0,6 s en un Chromium sin caché, con el servidor en el mismo equipo (R2). La web publicada sirve `csharp.wasm` comprimida con Brotli.
- Hallazgos corregidos, en una ronda, ninguno grave:
  - Medio (`probador`): una gramática que llegaba mal no se volvía a pedir.
  - Medio (`guardian`), en este documento: decía que las claves de formato conocido se tapan siempre.
  - Leves: un carácter interno en el nombre de un parámetro, marcas de Sphinx poco comunes, código sin leer que parecía un proyecto vacío, huecos en la prueba de los generadores y la nota de las llamadas seguras.
- La CI destapó un fallo anterior: al volver atrás enseguida a una dirección escrita a mano, Next recargaba la página y se perdía el proyecto abierto. Corregido en `navigation/fragment.ts`, con una prueba que fallaba siempre.
- Tras la ronda no hubo otra pasada de `probador` ni de `guardian`.
- Sin comprobar:
  - `app/main.py` del ejemplo no se ha ejecutado (sin FastAPI instalado).
  - Su servicio de C# se ha probado con .NET 8, no con el 10 que pide.
- Pendiente, sin tarea:
  - Con seis archivos que tumban la gramática se llega al tope de reinicios y el análisis no termina.
  - En un proyecto solo de Python, la instalación dice que ha mirado en `package.json`.
  - `[project.scripts]` de `pyproject.toml` no se lee.
  - Las directivas de Sphinx como `.. versionchanged::` se ven tal cual: la R9 solo cubre los roles.
  - Si solo fallan algunos archivos, los diagramas vacíos hablan solo de lo leído sin decirlo.

### 3.6 Ampliar el tapado de claves (2026-12-25)
- Rama: `tarea/3.6-tapado-de-claves`.
- Especificación: `docs/specs/fase-3/3.6-tapado-de-claves.md`, aprobada el 2026-12-25. R14 se añadió ese día con el visto bueno de Unai. Lo precisado al programarla, en «Cambios tras aprobarla», está por revisar por Unai.
- Hecho: R1 a R14. Las claves se tapan también en listas, condicionales, funciones, trozos partidos, órdenes y peticiones, y los textos largos con pinta de clave. Las reglas de asignación anteriores quedan como suelo (`security/floor.ts`). Detalle en `docs/arquitectura.md`.
- Comprobado:
  - `pnpm check`, `typecheck`, `test` (5.674 pruebas en el motor y 700 en la web), `build` y `e2e` (979 pasan y 260 se saltan) en Windows, con Playwright a 2 workers. La CI, en el pull request.
  - R6, con `fixtures` y cuatro proyectos públicos a un commit fijo (`fastify/fastify` 683453c, `nestjs/nest` ae947f4, `pallets/flask` 49943b5 y `dotnet-architecture/eShopOnWeb` 4da8212): 33 diferencias en unos 3.800 archivos. 20 son claves de ejemplo escritas en el código o en los README, 12 salen solo por R12 (huellas, hashes de tutoriales y una cabecera PNG) y 1 es un falso positivo de antes que se ha quitado (`%5BREDACTED%5D`).
  - Contra las reglas de `main`: 403.200 combinaciones, ninguna clave perdida. Antes de la última ronda, además, 1,27 millones de mutaciones de código (`probador`): una sola pérdida, ya corregida.
  - R11: el peor caso medido con 1 MB, 0,71 s sin otras pruebas en paralelo.
- Hallazgos corregidos, en dos rondas:
  - Graves: condiciones con comparaciones; textos hostiles de coste cuadrático (59 s con 1 MB); propiedades y colecciones de C#; algo entre el nombre y el valor; una comilla suelta antes en la línea, que dejaba ver la clave; archivos desde 27 KB que agotaban el presupuesto de lectura; y varias formas que antes se tapaban.
  - Medios: trozos separados por comentarios, variantes de `curl`, y falsos positivos en claves de traducción, clases CSS y rutas.
- Sin comprobar: el tapado a mano en el navegador; lo cubren las pruebas del motor y los E2E de exportación.
- Límites que quedan: en `docs/arquitectura.md`, «Secretos».
- Pendiente, sin tarea:
  - Reglas repetidas entre `floor.ts` y `assignments.ts` (`attributeKeys`, el valor sin comillas y las comillas escapadas).
  - Fallo anterior, ajeno a esta tarea: `test/readme-merge.test.ts` falló una vez con un caso al azar. Al unir un README que empieza por `<div>`, un comentario HTML con una línea en blanco dentro y un bloque `---`, una sección añadida puede quedar dentro de otra cosa. Semilla 840946091, camino `864:0:2:0:2:7:8:9`.
  - Resuelto en la 3.9: `test/adapter-contract.test.ts` (C#, archivos cortados) fallaba a veces por un operador partido en dos líneas.

### 3.7 Rutas de FastAPI que faltan (2026-12-25)
- Rama: `tarea/3.7-rutas-de-fastapi-que-faltan`.
- Especificación: `docs/specs/fase-3/3.7-rutas-de-fastapi-que-faltan.md`, aprobada el 2026-12-25. Lo precisado al programarla, en «Cambios tras aprobarla», está por revisar por Unai.
- Hecho: R1 a R10. Salen las rutas de `add_api_route` y `websocket`, también en un enrutador guardado en `self`. `py-api` suma tres rutas; los demás `expected.json` no cambian. Detalle en `docs/arquitectura.md`.
- Comprobado:
  - `pnpm check`, `typecheck`, `test` (5.772 pruebas en el motor y 701 en la web), `build` y `e2e` (985 pasan y 260 se saltan) en Windows, con Playwright a 2 workers. La CI, en el pull request.
  - 600 programas generados por marco y todos los `fixtures`, comparados con el código anterior: ninguna ruta perdida y ninguna de más en Flask, Quart y Django (`probador`).
- Hallazgos, ninguno grave:
  - Medio (`guardian`): R6 pedía ver la ruta en la ficha de función, donde no sale en ningún lenguaje. Queda sin añadir y apuntado para Unai.
  - Leves: una prueba que no probaba lo que decía, corregida. Una `self.app = FastAPI()` montada en otro sitio sale `exact` sin ese prefijo: apuntada como límite.
- Sin comprobar: contra un FastAPI en marcha.

### 3.8 Claves que siguen a la vista (2026-12-26)
- Rama: `tarea/3.8-claves-que-siguen-a-la-vista`.
- Especificación: `docs/specs/fase-3/3.8-claves-que-siguen-a-la-vista.md`, aprobada el 2026-12-25. Lo precisado al programarla, en «Cambios tras aprobarla», está por revisar por Unai.
- Hecho: R1 a R11; R12, salvo el tiempo mezclando formas. Detalle en `docs/arquitectura.md`.
- Comprobado:
  - `pnpm check`, `typecheck`, `test` (6.275 pruebas en el motor y 701 en la web), `build` y `e2e` (985 pasan y 260 se saltan) en Windows, con Playwright a 2 workers. La CI, en el pull request.
  - Medida contra la 3.6, con `fixtures` y los cuatro proyectos públicos de la 3.6 a los mismos commits: 10 diferencias en unos 3.800 archivos (3 por R1, 1 por R5 y 6 por R6). Todas son claves de prueba o de ejemplo, salvo la clave de JWT escrita en `eShopOnWeb`. Ninguna perdida. La medida previa de la especificación esperaba 10, 2 y 7.
  - Contra las reglas de la 3.6: 403.200 combinaciones y, `probador`, unas 330.000 más. Ninguna clave perdida.
- Hallazgos corregidos, en dos rondas:
  - Graves: textos hostiles de coste cuadrático (12 s con 1 MB), excepciones de R6 que dejaban pasar claves, YAML con mayúsculas o con `<<: *default`, nombres en mayúsculas, `setPassword` con guiones, cabeceras comparadas y listas de argumentos de Kubernetes.
  - Medios: descripciones de opciones, `MaxTokens`, traducciones y reglas de validación que se tapaban; CDATA, cadenas de conexión y variables sin comillas en el código.
- Pasa a la 3.9 (medio): con 1 MB que mezcla las dos peores formas tarda unos 1,0 s (la 3.6 sola, 0,87 s), y en textos de más de 100.000 caracteres no se vuelve a leer tras tapar. La prueba de esas parejas lleva un tope de 1,6 s.
- Tras la segunda ronda no hubo otra pasada de `probador` ni de `guardian`: la hace la 3.9.
- Sin comprobar: el tapado a mano en el navegador. Los proyectos medidos no usan las formas de R4 ni de R7 a R9.

### 3.9 Repaso de todo lo hecho (2026-12-29)
- Rama: `tarea/3.9-repaso`.
- Especificación: `docs/specs/fase-3/3.9-repaso.md`, con las 24 rondas, los 230 fallos uno a uno, «Para Unai» y «Decisiones por revisar».
- Hecho: R1 a R6, y R7 con el cierre que decidió Unai. Arreglados los 4 graves, 62 de los 63 medios y 118 leves. El otro medio, el 10, se queda así. Pendientes, 45 leves. Con «Para Unai» y «Decisiones por revisar», pasan a la 3.10.
- Comprobado:
  - `pnpm check`, `typecheck`, `test` (8.255 pruebas en el motor y 829 en la web), `build` y `e2e` (1.109 pasan y 262 se saltan) en Windows, con Vitest a 2 procesos y Playwright a 2. De las que se saltan, 144 son capturas a petición (`GLOSA_CAPTURES`) y las demás son de un solo navegador o dispositivo. La CI, en el pull request.
  - Contra `main`: en unas 15.000 comparaciones, ninguna clave que tapaba queda a la vista. Buscándolo aparte, un caso sin uso real, `i<n|0>{} || "K"`, apuntado para la 3.10. Las rutas, los símbolos y las relaciones de eShopOnWeb, fastify, flask y nest solo cambian donde se ha arreglado algo.
  - La web, en Brave, Chromium y WebKit.
- Cierre: la ronda 23 encontró 2 medios y la 24, otros 2, los cuatro en el tapado de claves. Unai decidió arreglarlos, revisar solo ese cambio y no hacer otra ronda completa.
- El análisis tarda un 30-36 % más que antes, casi todo por el tapado. Nest entero, 5,8 s en Node.
- `test/csharp-limits.test.ts` pasa al grupo `tiempos` de Vitest, con el mismo tope: en paralelo con otras fallaba a veces.
- Sin comprobar: un lector de pantalla, un iPhone y el despliegue con un repositorio enorme.
