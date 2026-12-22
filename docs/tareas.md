# Tareas de Glosa

El detalle de cada tarea (archivos, dependencias, criterios y verificación) está en la sección 10 de `PLAN.md`.

**Siguiente: 0.3** (la 0.4 también está desbloqueada: solo depende de la 0.2)

Estados: `pendiente`, `en curso`, `hecha`. M = `implementador-motor`, W = `implementador-web`.

## Fase 0: preparación y prueba de lo arriesgado

- **0.1** Plan y subagentes (sesión principal). Depende de: aprobación. Estado: `hecha`
- **0.2** Monorepo, motor vacío y CI (M). Depende de: 0.1 y pnpm instalado. Estado: `hecha`
- **0.3** Web vacía con CSP (W). Depende de: 0.2. Estado: `pendiente`
- **0.4** Gramáticas en Node (M). Depende de: 0.2. Estado: `pendiente`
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
- No comprobado: la CI de GitHub aún no se ha ejecutado. Se mira en el pull request; no está en verde hasta entonces.
- Comprobado de la 0.1: el hook bloqueó al `probador` cuando intentó crear `README.md`, y los subagentes arrancan con el modelo de su archivo.
- Decisiones (baratas de deshacer):
  - Biome 2.6.11 y no 2.6.12, como dice el plan: la 2.6.12 se publicó el 2026-12-22 y la bloquea `minimumReleaseAge`. El plan ya prevé usar la anterior.
  - Dos dependencias de desarrollo fuera de `PLAN.md` 3.1: `vite` 8.4.4 (`peerDependency` obligatoria de Vitest 5, con `autoInstallPeers` apagado) y `@types/node` 24.19.5 (tipos solo para las pruebas). Pendiente: Unai decide si se añaden a esa sección.
  - Pureza del motor con dos barreras (configuración de TypeScript y prueba de arquitectura); ver `docs/arquitectura.md`.
- Hallazgo del `probador`, ya corregido (medio): una directiva `/// <reference>` en `src` anulaba la barrera del compilador. Ahora el detector la señala. Se retiraron 9 pruebas de casos leves del detector; sus límites están en la cabecera de `packages/engine/test/architecture.ts`.
- Queda:
  - Fusionar el pull request y mirar el resultado de la CI.
  - Mirar la primera ejecución de Dependabot tras fusionar: no se ha podido comprobar que entienda el lockfile de pnpm 12.
  - Decisión de Unai sobre `vite` y `@types/node` en `PLAN.md` 3.1.
- Para las tareas siguientes (propuestas, no hechas):
  - 0.3: añadir `build` y `e2e` a `verify` y su job a la CI; `apps/web` declara su propio `typescript`; el primer `.tsx` en pruebas necesitará la opción `jsx`.
  - 0.4: al añadir `web-tree-sitter`, comprobar que `process` y `fetch` siguen sin compilar en `src`, porque los tipos de una dependencia pueden traer su propia directiva. Propuesta sin aprobar: pasar la prueba de arquitectura a tree-sitter y borrar el tokenizador hecho a mano.
