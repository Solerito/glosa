# Archivos hostiles

Las bombas no se guardan: las genera cada prueba.

## `unsafe-paths.zip`

Montado a mano con `packages/engine/test/zip-builder.ts`, el 2026-12-23. Sirve también para los
E2E de la 1.8.

Todo cuelga de `hostil/`, así que esa carpeta se quita de las rutas.

| Qué lleva | Qué debe salir |
|---|---|
| `package.json`, `src/constructor.ts`, `__proto__` | Archivos normales |
| `src/index.ts` dos veces | Vale la última y sale `read-error` |
| `enlace.ts`, enlace simbólico a `/etc/passwd` | Saltado como `unsafe-path`, sin seguirlo |
| `../fuera.ts`, `hostil/../../fuera.ts`, `/absoluto.ts`, `C:\windows.ts`, `hostil\barra.ts`, un nombre con NUL y otro de más de 1.024 caracteres | Siete diagnósticos `unsafe-path` y nada en el inventario |
