# Glosa

Web que analiza un proyecto de código en el navegador y genera referencia, README, diagramas y explicaciones. Plan completo en `PLAN.md`; estado y siguiente tarea en `docs/tareas.md`.

Responde siempre en español. Interfaz y textos en español; identificadores en inglés.

## Empezar una sesión
1. Lee `docs/tareas.md` y busca la tarea marcada como siguiente.
2. Lee en `PLAN.md` esa tarea y las secciones que cite. No leas el plan entero.
3. Comprueba con `git status` que no hay cambios sin guardar y crea la rama `tarea/N.M-nombre` desde `main` al día.

## Estructura
- `packages/engine`: motor puro. Entrada, inventario, adaptador, `ProjectModel`, generadores.
- `apps/web`: Next.js. Interfaz, worker, IndexedDB y tres rutas de servidor.
- `fixtures`: proyectos de referencia, código roto y archivos hostiles.

## Comandos
- `pnpm check` (Biome, con avisos como error), `pnpm typecheck`, `pnpm test`, `pnpm build` y `pnpm e2e`.
- `pnpm verify`: ejecuta `check`, `typecheck`, `test`, `build` y `e2e` en ese orden y para en el primer fallo.
- `pnpm grammars`: copia los `.wasm` y las consultas de las gramáticas a `apps/web/public/grammars` (fuera de git).
- Los E2E usan el puerto 3100 y necesitan un build previo si se lanzan sueltos.
- Navegadores de los E2E: `pnpm --filter @glosa/web exec playwright install chromium webkit`.

## Reglas que no se negocian
- El código analizado nunca se ejecuta y no sale del navegador, salvo la explicación con IA tras el aviso.
- Todo funciona sin IA.
- Nada se inventa: lo desconocido queda marcado como pendiente.
- Los generadores solo conocen el modelo intermedio. Añadir un lenguaje es añadir un adaptador.
- Nombres de archivo y símbolos van en el fragmento de la URL, nunca en la ruta, la consulta ni los registros.
- Gemini gratuito es solo para uso de Unai: la IA exige código de acceso. No abrirla a visitantes sin cambiar de proveedor o de plan.
- Sin dependencias fuera de `PLAN.md` 3.1 sin explicarlo antes.
- No usar la API del compilador de TypeScript: la versión 7 no la expone.

## Ciclo de cada tarea
La sesión principal coordina y comprueba; no programa, salvo arreglos mínimos.
1. El implementador que toque construye y deja en verde tipos, linter y pruebas.
2. `probador` intenta romperlo.
3. `guardian` revisa y clasifica: grave, medio o leve.
4. Lo grave y lo medio vuelve al implementador. Máximo dos rondas; si sigue, para y pregunta a Unai.
5. `documentador` actualiza la documentación.
6. La sesión principal ejecuta `pnpm verify` y resume en pocas líneas.

Al invocar un subagente:
- No pases `model`: pisaría el del archivo.
- Da todo el contexto: objetivo, archivos, criterios, qué no tocar y hallazgos anteriores.
- Los dos implementadores solo van en paralelo si el contrato está cerrado y no comparten archivos.

## Git
Las ramas, los commits, el push y los pull requests contra `main` los hace la sesión principal, nunca un subagente. Solo se hace commit con `pnpm verify` en verde. Unai revisa y fusiona.

Nada de push directo a `main` (salvo el primer commit), push forzado, `reset`, `merge` ni `rebase`. Al cerrar una tarea, para, para que Unai pueda hacer `/clear`.

## Avisos
- Windows: antes de arrancar un servidor, comprueba que el puerto está libre.
- Vitest lleva `fsModuleCache: false`: con la caché, los archivos nuevos no se prueban y no avisa.
- No llamar a `Parser.init` fuera del motor: sin la pila propia, un archivo de 4 KB cuelga el análisis.
- Antes de instalar una skill de terceros, lee todos sus archivos y descártala si algo es dudoso.
