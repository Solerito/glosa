# tree-sitter en un worker con proyectos reales

Tarea 0.5. Medido el 2026-12-23. Cómo funciona el worker: `docs/arquitectura.md`.

## Conclusión
Los objetivos medidos de `PLAN.md` 4.5 se cumplen, con las reservas de abajo. Se sigue con el plan y no hace falta cambiar los objetivos.

## Qué se midió
La web compilada para producción, con la CSP puesta, en la página `/laboratorio`. Cada archivo se lee, se analiza con tree-sitter y se recorre el árbol entero.

| Conjunto | Archivos | MB | Extensiones |
|---|---|---|---|
| StepScope | 107 | 0,38 | 86 `.ts`, 20 `.tsx`, 1 `.mjs` |
| Navaja | 179 | 1,57 | 79 `.py`, 64 `.ts`, 35 `.tsx`, 1 `.mts` |
| Un proyecto en C# | 200 | 0,84 | 200 `.cs` |
| Sintético | 1.000 | 8,37 | 732 `.ts`, 268 `.tsx` |

En estas tablas, 1 MB de tamaño son 1.000.000 de bytes. El conjunto sintético junta archivos `.ts` y `.tsx` reales de los proyectos, hasta unos 8 KB por archivo. Repite contenido.

- Tres repeticiones por conjunto y navegador. Se da la mediana.
- **Primera carga**: contexto nuevo del navegador, sin caché HTTP.
- **Segunda carga**: repetir el análisis en la misma página, con el worker arrancado y las gramáticas cargadas.
- Cancelar: se pulsa hacia la mitad del análisis.
- Control de la medida del hilo principal: se mete a propósito una tarea de 120 ms. El monitor la vio (120 ms en Chromium, 134 ms en WebKit).
- Violaciones de CSP o peticiones externas durante el banco: 0.

## Cómo repetirlo
Desde la 1.8, `/laboratorio` no existe y el banco mide las pantallas de verdad: tiempo total, tareas largas, memoria y cancelar. Las tablas de este documento son de la 0.5.

Hacen falta Git, los navegadores de Playwright (ver `README.md`) y el puerto 3200 libre. Cada carpeta debe ser un repositorio Git.

PowerShell:
```
$env:GLOSA_BENCH_PROJECTS = "<carpeta1>;<carpeta2>;<carpeta3>"
pnpm --filter @glosa/web bench:worker
```
En Linux o macOS las carpetas se separan con `:` en vez de `;`.

- `bench:worker` compila antes de medir.
- Sin `GLOSA_BENCH_PROJECTS`, la prueba se salta.
- Copia a una carpeta temporal solo los archivos de código que Git tiene registrados, sin `.env*`. La borra al acabar.
- El conjunto sintético se genera con los `.ts` y `.tsx` de esas carpetas.
- Deja un JSON por navegador en `GLOSA_BENCH_OUT` o, si no se indica, en `glosa-bench-results` dentro de la carpeta temporal del sistema. No lleva nombres de archivo de los proyectos.
- No entra en `pnpm e2e` ni en la CI.

El código está en `apps/web/bench/`.

## Máquina y navegadores
- Intel Core i7-12650H (16 hilos), 15,7 GB de RAM, Windows (10.0.26300, x64), Node 24.15.0.
- Chromium 161.0.8219.4 y WebKit 27.2, los de Playwright.

## Tiempo total

| Conjunto | Navegador | Primera carga, mediana | Primera carga, cada repetición | Segunda carga, mediana |
|---|---|---|---|---|
| StepScope | Chromium | 0,39 s | 0,76 / 0,35 / 0,39 s | 0,19 s |
| StepScope | WebKit | 0,52 s | 0,74 / 0,46 / 0,52 s | 0,28 s |
| Navaja | Chromium | 0,73 s | 2,30 / 0,73 / 0,71 s | 0,58 s |
| Navaja | WebKit | 0,88 s | 2,38 / 0,88 / 0,88 s | 0,62 s |
| Un proyecto en C# | Chromium | 0,59 s | 1,28 / 0,54 / 0,59 s | 0,46 s |
| Un proyecto en C# | WebKit | 0,90 s | 1,42 / 0,90 / 0,80 s | 0,48 s |
| Sintético | Chromium | 3,6 s | **13,2** / 2,5 / 3,6 s | 3,0 s |
| Sintético | WebKit | 3,4 s | **13,1** / 3,4 / 3,4 s | 3,2 s |

**La primera lectura de archivos recién copiados es mucho más lenta**, y la mediana lo esconde. En la primera repetición del conjunto sintético, leer costó 9,8 s en Chromium y 10,7 s en WebKit. Se sospecha del antivirus; no está confirmado.

No hubo reinicios del worker ni archivos con errores de sintaxis.

## Fases (primera carga, medianas)
Milisegundos. Las medianas de cada fase no suman la mediana del total.

| Conjunto | Navegador | Arranque | Gramáticas | Lectura | Análisis | Recorrido |
|---|---|---|---|---|---|---|
| StepScope | Chromium | 35 | 98 | 94 | 93 | 45 |
| StepScope | WebKit | 48 | 95 | 206 | 96 | 47 |
| Navaja | Chromium | 30 | 92 | 150 | 315 | 122 |
| Navaja | WebKit | 47 | 105 | 302 | 281 | 105 |
| Un proyecto en C# | Chromium | 29 | 76 | 137 | 221 | 67 |
| Un proyecto en C# | WebKit | 44 | 109 | 393 | 221 | 63 |
| Sintético | Chromium | 27 | 62 | 877 | 1.726 | 803 |
| Sintético | WebKit | 33 | 135 | 1.246 | 1.389 | 555 |

## Hilo principal, cancelar y memoria

| Conjunto | Navegador | Hilo principal | Cancelar: interfaz | Cancelar: worker nuevo listo | Memoria, pico |
|---|---|---|---|---|---|
| StepScope | Chromium | 0 tareas largas | 4 a 18 ms | 21 a 27 ms | 93 MB |
| Navaja | Chromium | 0 tareas largas | 3 a 7 ms | 23 a 31 ms | 100 MB |
| Un proyecto en C# | Chromium | 0 tareas largas | 3 ms | 20 a 25 ms | 116 MB |
| Sintético | Chromium | 0 tareas largas | 4 a 7 ms | 21 a 35 ms | 109 MB |
| StepScope | WebKit | hueco máximo 44 ms | 18 a 22 ms | 75 a 94 ms | no se mide |
| Navaja | WebKit | hueco máximo 36 ms | 22 a 23 ms | 59 a 92 ms | no se mide |
| Un proyecto en C# | WebKit | hueco máximo 63 ms | 19 a 20 ms | 47 a 76 ms | no se mide |
| Sintético | WebKit | hueco máximo 38 ms | 19 a 21 ms | 78 a 94 ms | no se mide |

La memoria es la privada del proceso de la pestaña según el sistema operativo, donde 1 MB son 1.048.576 bytes. La columna es la mediana de los picos; el peor pico fue 132 MB. Antes de analizar ocupaba entre 30 y 34 MB.

## Frente a los objetivos de 4.5

| Objetivo | Medido | Estado |
|---|---|---|
| 1.000 archivos TypeScript (~8 MB) en 15 s o menos | 2,5 a 3,6 s; 13,2 y 13,1 s en la primera lectura | Cumple, con poco margen en la primera lectura |
| Ninguna tarea de más de 50 ms en el hilo principal | Chromium: ninguna. WebKit: un hueco de 63 ms | Cumple en Chromium. En WebKit no se puede afirmar |
| Progreso al menos cada 250 ms | Hay una prueba E2E fija. Medida suelta del implementador: mayor hueco de 213 ms en Chromium y 233 ms en WebKit | Cumple |
| Cancelar en menos de 500 ms | Menos de 100 ms | Cumple |
| Memoria con 1.000 archivos por debajo de 700 MB | Peor pico 109 MB, solo en Chromium | Cumple en Chromium, sin contar modelo ni fuentes |
| JavaScript inicial de `/` de 200 kB comprimidos o menos | 136,8 kB (medida del implementador; el laboratorio, 143,0 kB) | Cumple. Todavía no se vigila en la CI |

El plan manda parar si el worker falla o tarda más del doble del objetivo. No ha pasado.

## Extrapolación
Se estima con la parte TypeScript y TSX de cada proyecto, en primera carga: tiempo fijo más el coste por archivo o por byte.

| Desde | Navegador | A 1.000 archivos | A 8 MB |
|---|---|---|---|
| StepScope | Chromium | 2,3 s | 5,0 s |
| StepScope | WebKit | 3,5 s | 7,7 s |
| Navaja | Chromium | 3,2 s | 3,9 s |
| Navaja | WebKit | 3,5 s | 4,2 s |

## Peso de los `.wasm`
Comprimidos, medida del implementador: runtime 84 kB, `typescript` 142, `tsx` 145, `javascript` 51, `python` 69 y `csharp` 350.

## Límites de la medida
- **Variación.** Según el implementador, otra pasada con el mismo código fue más rápida en Chromium (primera carga de 263, 549, 458 y 2.437 ms, en el orden de los conjuntos). En otra, la primera lectura del conjunto sintético dio 14,8 y 14,4 s de total, al borde de los 15 s. Hay que contar con variaciones de hasta un 50 %.
- **El recorrido es un mínimo.** El `extract` real costará más.
- **La memoria** no incluye el modelo ni las fuentes retenidas. Solo se mide en Chromium.
- **WebKit** no tiene API de tareas largas: se mide el mayor hueco del hilo principal.
- **Una sola máquina.**
- **Sin comprobar:** Safari real, móviles reales, Vercel, lector de pantalla real, una gramática colgada en un navegador real (solo con un worker simulado) y el corte de 120 s con archivos reales.

## Medidas de la 1.8
2026-12-24. Chromium, en el portátil, con archivos recién copiados. No son comparables con las tablas de arriba: ahora se hace el análisis entero.

| Qué | Medido |
|---|---|
| 1.000 archivos, sin lectura adelantada | 17 s |
| 1.000 archivos, adelantando 8 | 5 s |
| 1.000 archivos, en caliente | 3,6 s |
| Pico de memoria | unos 340 MB |
| Cancelar | 12 ms |
| 19.000 archivos: revisión | 0,7 s |
| 19.000 archivos: excluir una carpeta | 50 ms |
| JavaScript inicial de `/`, comprimido (tope 200 kB) | 171 kB |
| Recibir un resultado de 600 archivos y 17 MB | unos 0,7 s del hilo principal |

El último ocupa el hilo principal más de 50 ms. Mirarlo en la 1.10 o la 1.11.

## Pila de 4 MiB en el navegador
Archivos con `;!` repetido.
- Firefox 162.0.1 de Playwright, a mano: con 2.050 repeticiones se analiza. Con 20.000, 100.000 y 400.000 el archivo sale `crashed`, hay un reinicio y el archivo siguiente se analiza.
- Chromium y WebKit: mismo resultado (medida del implementador).
