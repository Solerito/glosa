# Glosa

Glosa será una web que analiza un proyecto de código en el navegador y genera referencia, README, diagramas y explicaciones. El código analizado no saldrá del navegador, salvo el fragmento que se envíe a la IA para explicarlo, siempre con aviso previo.

Estado: en desarrollo. Hoy hay un motor (`@glosa/engine`) que abre un zip o una carpeta, analiza el proyecto y lo exporta como referencia en Markdown, y una web (`@glosa/web`) con una política de seguridad de contenido (CSP) estricta que ya analiza proyectos de TypeScript, JavaScript, Python y C#, enseña su referencia, la exporta en Markdown, redacta su README y dibuja sus diagramas. Está desplegada en <https://glosa-liard.vercel.app> (ver `docs/despliegue.md`). Todo lo demás está planeado en `PLAN.md` y su avance en `docs/tareas.md`.

## Qué se puede hacer en la web
1. Soltar un `.zip` o una carpeta, elegirlos con un botón o abrir el ejemplo, que tiene partes en TypeScript, Python y C#. También abrir un repositorio público de GitHub pegando su dirección, con la rama, etiqueta o commit si se quiere. Lo descarga el servidor de Glosa, sin guardarlo, y admite hasta 40 MB comprimidos.
2. Revisar qué se va a leer y qué no, y por qué. Incluir o excluir archivos y carpetas.
3. Analizar en el navegador, viendo el avance, y cancelar. Lenguajes: TypeScript, JavaScript, Python y C#. De C# salen los tipos, sus miembros, los comentarios XML, de qué archivos depende cada uno, qué hereda de qué, quién llama a quién y las rutas de los controladores y las Minimal APIs de ASP.NET; las rutas convencionales no. Los archivos generados no se analizan. De Python salen los símbolos, los docstrings, qué importa cada archivo, qué hereda de qué, quién llama a quién y las rutas de FastAPI, Flask y Django. Lo que no se sabe con seguridad no se da por seguro.
4. Recorrer la referencia: carpetas, módulos y endpoints. De cada módulo, su comentario, imports, símbolos y código.
5. Abrir la ficha de un símbolo: firma, comentario, parámetros, errores, su código con notas, a quién llama y quién lo llama. Las llamadas seguras van aparte de las posibles. Si viene de GitHub, enlaza a sus líneas.
6. Ver un resumen: archivos por lenguaje, símbolos, endpoints, relaciones, porcentaje documentado y avisos.
7. Buscar (`Ctrl+K`, `⌘K` o `/`), ver qué falta por documentar y reabrir o borrar los proyectos, que se guardan solos en el navegador salvo que sean demasiado grandes o este no lo permita.
8. Descargar la documentación en un `.zip` de Markdown, o copiar un módulo o una ficha.
9. Leer en `/privacidad` qué sale del navegador y borrar todo lo guardado.
10. Preparar el README del proyecto: elegir plantilla, ver de qué archivo sale cada dato, quitar, añadir, ordenar y editar secciones, y copiarlo o descargarlo. El borrador se guarda con el proyecto.
11. Si el proyecto ya tiene README, unirlo con lo generado eligiendo sección por sección, con las diferencias por líneas. Con las elecciones de entrada no cambia nada de lo escrito. El zip de la documentación puede llevar ese README, unido o nuevo.
12. Ver cinco diagramas: dependencias, clases, llamadas, entidades (Prisma y SQL) y arquitectura. Moverlos y ampliarlos con ratón, dedos o teclado, abrir la documentación de una caja o verlos como tabla.
13. Quedarse con la parte que interesa: filtrar, abrir y cerrar carpetas, ver los ciclos de imports y elegir de qué función parten las llamadas.
14. Llevarse lo que se ve como SVG, PNG o Mermaid, o copiar el Mermaid.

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
- `pnpm e2e`: pruebas de extremo a extremo con Playwright (Chromium, WebKit y móvil) sobre la web ya compilada, en el puerto 3100. Si se lanza suelto, hace falta un `pnpm build` previo. No salen a la red: el servidor de prueba usa un GitHub de mentira.

## Arrancar la web
- Desarrollo: `pnpm --filter @glosa/web dev`. Next en desarrollo muestra avisos de `style-src` en la consola; la página funciona.
- Producción: `pnpm --filter @glosa/web build` y después `pnpm --filter @glosa/web start`.

`dev` y `build` copian antes las gramáticas y empaquetan el ejemplo.

Comprobar cabeceras y CSP de una web en marcha: `pnpm --filter @glosa/web check:headers <url>`.

## Medir el worker
`pnpm --filter @glosa/web bench:worker`. Cómo se usa y resultados en `docs/pruebas/tree-sitter-en-worker.md`.

## Estructura actual
- `packages/engine`: el motor. Hoy abre zips y carpetas y hace el inventario (`openInput`), analiza código con tree-sitter (`createCodeParser`), lo resalta (`createHighlighter`), saca sus símbolos (`languageAdapters`: TypeScript, JavaScript, Python y C#), relaciona unos archivos con otros (`linkProject`), define el modelo y los contratos, comprueba proyectos guardados (`readStoredProject`) y tiene pruebas de arquitectura. También detecta endpoints, mide la cobertura, tapa claves y exporta a Markdown (`analyzeProject` y `exportProject`). También genera un README por secciones y lo une con el que ya hubiera (`buildReadme` y `mergeReadme`). También saca los grafos de dependencias, clases, llamadas y arquitectura (`buildDiagram` y `cyclesOf`). También saca las tablas de Prisma y SQL, con sus campos y relaciones, y su diagrama. También coloca los diagramas y los escribe en SVG y Mermaid (`layoutDiagram`, `renderSvg` y `renderMermaid`).
- `apps/web`: la web con Next.js. Hoy tiene la entrada de proyectos (con la ruta `/api/repo` para GitHub), la revisión, el análisis en un Web Worker, la referencia con la ficha, el buscador, la cobertura, el guardado, el resumen, la exportación, el editor de README, los diagramas, la página de privacidad y la CSP.
- `fixtures/projects`: proyectos de referencia en TypeScript, JavaScript, Python y C#.
- `fixtures/github`, `fixtures/windows` y `fixtures/malicious`: un zip de GitHub, otro de `Compress-Archive` y otro con rutas hostiles.
- `scripts/copy-grammars.mjs`: `pnpm grammars` copia los `.wasm` y las consultas de las gramáticas a `apps/web/public/grammars` (fuera de git).
- `scripts/pack-sample.mjs`: empaqueta `fixtures/projects/sample`, el ejemplo de la web, en `apps/web/public/sample` (fuera de git).
- `docs/`: tareas, arquitectura, especificaciones y pruebas medidas.
- `.github/`: CI y Dependabot.

## Licencia
MIT. Ver `LICENSE`.
