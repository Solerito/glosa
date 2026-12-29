# Arquitectura

Describe lo que hay hoy (hasta el bloque B de la tarea 3.10). Lo planeado está en `PLAN.md`. Desplegado en <https://glosa-liard.vercel.app>; ver `docs/despliegue.md`.

## Monorepo
- Gestor: pnpm 12.30.1. `pnpm-workspace.yaml` declara `packages/*` y `apps/*`; hoy existen `packages/engine` y `apps/web`.
- Los scripts de la raíz (`check`, `typecheck`, `test`, `build`, `e2e`) ejecutan los de cada paquete con `pnpm -r`. `verify` los encadena: `check`, `typecheck`, `test`, `build` y `e2e`.
- Biome da formato y linter. Ignora `.claude`, `docs`, `fixtures` y todo el Markdown.
- `tsconfig.base.json` es estricto (`strict`, `noUncheckedIndexedAccess`, `verbatimModuleSyntax`, entre otros), con `lib: ["es2024"]` y `types: []`.

## Paquete del motor
`packages/engine` (`@glosa/engine`, privado). Su `index.ts` exporta:
- La entrada: `openInput`, `omittedFolderReason` y los tipos `OpenedInput`, `ReadResult`, `InputFailure` y `SourceLanguage` (ver «Entrada e inventario»).
- El análisis: `createCodeParser`, `createHighlighter`, los errores, `GrammarHost`, `HighlightHost` y sus tipos (ver «Resaltado»).
- El modelo: sus tipos, `MODEL_VERSION`, `moduleId`, `symbolId`, `createSymbolIds` y `readStoredProject`.
- Los adaptadores: `languageAdapters` y `SymbolAdapter` (ver «Adaptadores»).
- El enlazador: `linkProject` y los tipos `LinkInput` y `LinkResult` (ver «Enlazador»).
- La cobertura: `measureCoverage` (ver «Cobertura»).
- El tapado de claves: `redactSecrets`, `redactDoc` y `redactSymbol` (ver «Secretos»).
- El recorrido entero: `analyzeProject` y los tipos `AnalyzeRequest`, `AnalyzeProgress` y `AnalyzeResult` (ver «`analyzeProject`»).
- La referencia: `buildReference` y los tipos `Reference`, `ReferenceModule`, `ReferenceSymbol`, `ReferenceLink`, `ReferenceCalls` y `ReferenceEndpoint` (ver «Referencia»).
- La exportación: `exportProject`, `ExportResult`, `createSectionRenderer` y `MarkdownSection` (ver «Markdown»).
- El README: `buildReadme`, `renderReadme`, `mergeReadme`, `renderMerge` y los tipos `ReadmeTemplate`, `ReadmeSectionId`, `ReadmeSection`, `ReadmeDocument`, `ReadmeChoice` y `ReadmeMergeEntry` (ver «Generador de README»). La web usa las cuatro funciones (ver «Editor de README»).
- Los grafos: `buildDiagram`, `cyclesOf`, `MAX_DIAGRAM_NODES` y los tipos `DiagramRequest` y `DiagramScope` (ver «Grafos»). La web usa `buildDiagram` y `cyclesOf` (ver «Pantalla de diagramas»).
- La colocación y los formatos: `layoutDiagram`, `diagramScene`, `renderSvg`, `renderMermaid`, `fitLabel` y los tipos `DiagramScene*` (ver «Colocación y formatos»). La web usa `layoutDiagram`, `diagramScene`, `renderSvg` y `renderMermaid`.
- Los tipos del protocolo y de los adaptadores.

Carpetas y archivos:
- `src/model`: tipos compartidos y lectura de proyectos guardados (ver «Modelo»).
- `src/input`: abre un zip o una carpeta y hace el inventario (ver «Entrada e inventario»).
- `src/protocol.ts`: tipos de los mensajes con el worker (ver «Contratos»).
- `src/adapters`: el contrato (`types.ts`), el registro (`registry.ts`), los adaptadores de TypeScript y JavaScript, de Python y de C#, y lo común en `shared/` (ver «Adaptadores»).
- `src/linking`: une lo que ha dado cada archivo (ver «Enlazador»).
- `src/analysis`: `coverage.ts` (ver «Cobertura»), `facts/` (ver «Hechos del proyecto») y `schemas/` (ver «Esquemas de base de datos»).
- `src/security`: tapa claves en textos (ver «Secretos»).
- `src/analyze.ts`: une las piezas (ver «`analyzeProject`»).
- `src/generators`: `reference/` (ver «Referencia»), `export/` (ver «Markdown»), `readme/` (ver «Generador de README»), `diagrams/` (ver «Grafos» y «Colocación y formatos»), `markdown.ts` (escape y tablas, común a `export/` y `readme/`), `unread.ts` (ver «Código sin leer») y `texts.ts`, textos en español de los documentos. Los del README están en `readme/texts.ts`.
- `src/parsing`: `code-parser.ts`, `highlighter.ts`, `runtime.ts`, `grammar-loader.ts` y `grammar-host.ts`.
- `src`: código del motor. Su `tsconfig.json` hereda la base y añade `skipLibCheck`.
- `test`: pruebas con Vitest. Su `tsconfig.json` añade `types: ["node"]` y `skipLibCheck`.
- `vitest.config.ts` lleva `fsModuleCache: false`: con la caché, los archivos nuevos no se prueban y no avisa. Lleva también `server.deps.inline: ["web-tree-sitter"]`, para que `vi.resetModules` arranque un runtime nuevo. Tiene dos proyectos: `motor` y `tiempos`. El segundo (`test/secrets-time.test.ts`, `test/secrets-break-time.test.ts`, `test/secrets-visible-time.test.ts`, `test/secrets-time-310.test.ts`, `test/csharp-limits.test.ts` y `test/facts-hostile.test.ts`) se ejecuta al principio y de una en una: tras las demás, el procesador va más lento. `test/timing.ts` se queda con la mejor de hasta tres medidas; el límite es 1 s y, en la CI, 3 s.
- Dependencias: `web-tree-sitter` 0.27.3, `zod` 4.6.7, `fflate` 0.8.4 (solo en `generators/export`), `smol-toml` 1.9.1 (en `analysis/` y `adapters/python`), `yaml` 2.9.1 (solo en `analysis/`), `markdown-it` 15.2.0 (solo en `generators/readme`) y `@dagrejs/dagre` 3.1.5 (solo en `generators/diagrams`).
- `package.json` declara `sideEffects`, para que el empaquetador de la web pueda quitar lo que no se usa. La única excepción es `src/model/schema.ts`, que configura `zod` al importarse (ver «`zod` sin JIT»): si se quitara, saltaría la CSP. `test/side-effects.test.ts` comprueba que ningún otro módulo de `src` hace nada al importarse.

## `analyzeProject`
`analyze.ts` lleva una entrada ya abierta (`openInput`) hasta un `StoredProject`. Los requisitos están en `docs/specs/fase-1/1.6-referencia-y-markdown.md`. La web lo llama desde su worker.

El analizador, `hash` (SHA-256), el reloj, la señal y `onProgress` llegan de fuera. Plazos por defecto: 2 s por archivo, 120 s en total y 60 s para cargar una gramática.

### Pasos
1. `select(overrides)`, siempre. Cada archivo del inventario queda en `files`.
2. Archivo a archivo: lee, resume sus bytes y guarda el texto en `sources`. Los manifiestos y la configuración van además al enlazador, y los esquemas (`.prisma` y `.sql`) se apartan para el paso 4. Si es código, esconde las claves, carga la gramática si falta, analiza y extrae. Si el adaptador tiene `prepare`, la gramática recibe el texto preparado y `extract`, el original (con las claves ya escondidas). `bodyHash` es el resumen de `hashText`.
3. `linkProject` con todas las rutas del inventario. Los archivos de prueba van sin `endpoints`, `mounts`, `routers` ni `constants`.
4. Lee los esquemas (ver «Esquemas de base de datos»), tapa lo que falta, saca los hechos (ver «Hechos del proyecto»), quita diagnósticos repetidos, monta el modelo y mide la cobertura.

El progreso tiene las fases `read`, `load`, `parse`, `link` y `generate`. `read` y `parse` se alternan y `done` cuenta archivos.

### Fallos
| Qué pasa | Resultado |
|---|---|
| `select` falla (por ejemplo, sin código compatible) o la lectura responde `stopped` | `failed` con su código |
| El runtime no carga | `failed`, `runtime-unavailable` |
| Un archivo rompe el runtime | `crashed` con su ruta. Con el runtime ya muerto o roto al cargar, con `null` |
| La señal se cancela | `cancelled`, sin proyecto |
| Lectura, tiempo, gramática o adaptador de un archivo | El archivo queda `failed` con su diagnóstico y se sigue |
| Se pasa el tiempo total | Lo que falta queda `skipped` (`limit`) y sale `limit-reached`, `params.limit: "total-time"` |

`avoid.files` no se leen. Los archivos de una gramática de `avoid.grammars` se leen y no se analizan. Si `hash` u `onProgress` rechazan o lanzan, el error no se captura: `analyzeProject` rechaza.

### Claves
- Antes de analizar, `hideSecrets` hace una copia del código con cada carácter de una clave cambiado por una marca (`ꙮ`). Las barras invertidas y los saltos de línea se quedan. Mide lo mismo y no mueve líneas, así que las posiciones valen. Lo que se recorte de ella ya va tapado.
- En una clave partida, solo el primer trozo lleva `ꙮ`. Los demás llevan `ꙭ`, para no contarla dos veces. Si el código original ya trae alguna de las dos, se usa otra pareja (`marksFor`, en `security/finding.ts`).
- El adaptador solo ve esa copia, y recibe además `has`, que dice si una ruta está en el inventario (solo lo usa Python). Después, `maskHidden` cambia las marcas por `***` y `redactSecrets` vuelve a mirar los textos. Una clave partida cuenta como una.
- Se tapan símbolos, comentarios, módulos, destinos externos, rutas de endpoints, nombres y tipos de las tablas, diagnósticos, nombre y origen del proyecto. Por archivo con algo tapado sale `secret-redacted` con `params.count`.
- No se tapan `sources`, las rutas de archivos ni los identificadores (`id`, `moduleId` y `parentId`).
- En los archivos de un adaptador con `extendedSecrets` (hoy solo C#) se buscan además sus formas de clave (ver «Secretos»). En el resto de archivos, en el nombre y origen del proyecto y en el nombre de paquete externo, no.

## Esquemas de base de datos
`readSchemas` (`analysis/schemas/read.ts`) recibe el texto de los `.prisma` y `.sql` leídos y devuelve las `entities` del modelo y sus avisos. No ejecuta nada ni se conecta a ninguna base de datos. Los requisitos y los límites conocidos están en `docs/specs/fase-2/2.6-entidad-relacion.md`.

| Archivo de `analysis/schemas` | Qué hace |
|---|---|
| `read.ts` | Agrupa los archivos en esquemas, los ordena y llama al lector de cada uno. |
| `prisma-blocks.ts` | Parte un `.prisma` en bloques, líneas y campos. |
| `prisma.ts` | Tablas y relaciones de Prisma. |
| `sql-lexer.ts` | Parte el SQL en piezas y sentencias, sin recursión ni expresiones regulares. |
| `sql-cursor.ts` | Recorre las piezas de una sentencia. |
| `sql.ts` | Aplica cada sentencia. |
| `sql-tables.ts` | Las tablas mientras se aplican y sus claves al acabar. |
| `report.ts` | Los avisos y los topes. |

### Qué forma un esquema
- Prisma: los `.prisma` de una misma carpeta.
- SQL: los `.sql` de una misma carpeta. Si cuelgan de una llamada `migrations`, `migration` o `migrate`, todos los de esa (`schemaFolder`, en `model/conventions.ts`).
- No se leen las migraciones que cuelgan de la carpeta de un `.prisma`, ni las de al lado que llevan `migration_lock.toml`: saldrían las tablas dos veces.
- Cada esquema va aparte: puede repetir nombres de tabla y sus relaciones no salen de él.

### Orden de las migraciones
- Por ruta, con los números comparados como números (`2_` antes que `10_`). Dentro de cada archivo, de arriba abajo.
- Con nombres de Flyway (`V1_1__x.sql`) manda la versión, y los `R__` van al final.
- No se aplica lo que deshace: `down.sql`, `*.down.sql`, los `U` de Flyway y, dentro de un archivo, lo que va tras la marca «down» de dbmate, goose o sql-migrate hasta la siguiente «up».

### Qué se entiende
- Prisma: los `model`, con sus campos, claves, únicos y `@relation`. Dos listas enfrentadas son muchos a muchos. Un `enum` o un `type` no es una tabla. Se usan los nombres del modelo, no los de `@map`.
- SQL (PostgreSQL, MySQL, SQLite y SQL Server): `CREATE TABLE`, `ALTER TABLE` (añadir, quitar, renombrar y cambiar), `DROP TABLE`, `RENAME TABLE`, `sp_rename`, `ALTER TYPE … RENAME` y los índices únicos.
- De un bloque `DO $$ … $$` se aplican sus `CREATE TABLE` y `ALTER TABLE`, en todas las ramas de un `IF`.
- Las temporales no salen y duran lo que su archivo. Las vistas y los índices que no son únicos se saltan.
- Una clave ajena da una relación. Es de uno a uno si sus columnas son clave o únicas; si no, de uno a muchos.
- Los tipos `long raw`, `long text` y `long blob` salen enteros. Un `INDEX … HASH (…)` de SQL Server es un índice, no una columna.
- `DROP SCHEMA … CASCADE` borra sus tablas. Sin `CASCADE` ni `RESTRICT`, solo si el archivo es de MySQL; `DROP DATABASE`, solo en MySQL. Se decide archivo a archivo: es de MySQL si trae un nombre entre comillas invertidas, `AUTO_INCREMENT` o `ENGINE=` con un motor conocido. En MySQL no se borran las tablas escritas sin esquema.

### Avisos
- `schema-unsupported`: sentencia sobre tablas que no se entiende, tabla que no se ha visto crear o definida dos veces, clave ajena a una tabla que no aparece, columna o restricción que no aparece, bloque o línea de Prisma roto, o cadena o comentario sin cerrar. Como mucho 20 por archivo, con línea. El resto se sigue leyendo y el archivo queda `partial`.
- `limit-reached`: `params.limit` es `entities` o `entity-fields`.
- Si el lector de un esquema falla, sus archivos quedan `failed` (`adapter-failure`) y los demás se leen.
- Cuenta dentro del tiempo total: lo que no da tiempo a leer queda `skipped` (`limit`).
- No se avisa del SQL montado en una variable (`EXEC(@sql)`): no se ve.

### Qué no entra nunca
Ningún valor: `DEFAULT`, `CHECK`, `INSERT`, datos de `COPY`, la `url` del `datasource` ni las listas de valores de un tipo `enum('a','b')`. Del esquema entran nombres, tipos, claves y relaciones.

### Topes
| Constante (`report.ts`) | Valor |
|---|---|
| `MAX_ENTITIES` | 2.000 tablas en todo el proyecto |
| `MAX_FIELDS` | 500 campos por tabla |
| `MAX_NAME` | 256 caracteres de un nombre |

## Referencia
`buildReference(model)` (`generators/reference/build.ts`) devuelve datos, sin texto en español ni Markdown.
- Módulos ordenados por ruta, con su comentario, qué importan, quién los importa, sus endpoints y sus símbolos en árbol.
- En el árbol, los exportados van primero y las sobrecargas juntas (`declarations`).
- De cada símbolo: `inherits`, `inheritedBy`, `calls` y `calledBy`. Las llamadas separan las `exact` de las `possible`.
- Si el comentario de un archivo no tiene resumen ni descripción, usa el texto de `@fileoverview`, `@file`, `@overview` o `@packageDocumentation`.
- `generators/identity.ts` decide qué declaraciones son un mismo símbolo, para la referencia, la cobertura, el diagrama de clases y la web. `symbolKeys` junta sobrecargas y tipos en partes, y separa `Result` de `Result<T>`; entonces el título es `Result<T>`. `nameKey` es lo que comparten los que se leen igual. `shownDeclarations` da las que se enseñan.

## Markdown
`exportProject(project, options, onProgress?)` devuelve `{ ok: true, fileName, mimeType, bytes }` con un `.zip`. Otro formato que no sea `markdown` da `unsupported-format`. La web lo llama desde su worker (ver «Exportar y copiar»). El nombre del archivo es el del proyecto, saneado, con `-docs.zip`.

`createSectionRenderer(model, reference?)` devuelve una función que escribe una parte suelta: la página de un módulo o el trozo de un símbolo, con los mismos enlaces que en el zip. Da `null` si el zip no la lleva. No importa `fflate`.

| Archivo de `generators/export` | Qué hace |
|---|---|
| `export.ts` | Une el resto y pide el zip, con fecha fija: mismo proyecto, mismos bytes. |
| `zip.ts` | Escribe el zip con `fflate`, archivo a archivo: cada texto se genera justo antes de comprimirlo. Avisa del avance cada 100 archivos o 256 Ki caracteres. |
| `prepare.ts` | Dónde va cada página y cada ancla. Lo comparten el zip y la copia. |
| `section.ts` | `createSectionRenderer`. |
| `module-page.ts` | La página de cada módulo y el trozo de un símbolo. |
| `overview-pages.ts` | Índice, endpoints y cobertura. |
| `names.ts` | Nombres de página válidos en los tres sistemas (rutas de 180 caracteres como mucho) y anclas como las de GitHub. |
| `links.ts` | Enlaces relativos entre páginas. |

El escape está en `generators/markdown.ts`: escapa el texto del código y solo reconstruye código, listas, negrita y enlaces seguros. Los enlaces se añaden por un único sitio (`addLink`), que escapa el `!` de delante: ningún texto acaba en imagen.

- El zip lleva `indice.md` y `cobertura.md` siempre, `modulos/<ruta>.md` y `endpoints.md` (si hay) con `include.reference`, y `README.md` si se le da uno. Ese README va tal cual, sin escapar.
- Un miembro privado no tiene sección.
- Con origen GitHub, la línea de cada símbolo lleva enlace.
- Un parámetro de resto sale con su nombre y «(resto)», sin `...` ni `*`: la página no usa la sintaxis de un lenguaje.
- La herencia de un comentario se dice como está escrita: `<inheritdoc/>` si el comentario es XML y `@inheritDoc` en los demás.
- Un `@example` cuyo código escribe una valla dentro de un texto sale entero como código. Fuera de las vallas de un ejemplo, `\_` y `\*` conservan la barra.
- Una dirección suelta que acaba en una entidad (`www.example.com&nbsp;`) se ve como está escrita. Un `2) # texto` detrás de una lista numerada sangrada no sale como título.
- En un comentario XML, el código de un elemento de lista queda dentro de él.

## Código sin leer
`unreadSources(model)` (`generators/unread.ts`) cuenta los archivos de código fallidos y dice si no se ha leído ninguno. Con fallos, no encontrar algo no significa que no esté.

| Dónde | Qué dice |
|---|---|
| Exportación, índice y cobertura | Sin nada leído, lo dice en vez de la lista o las cifras. Con parte, cuántos faltan. |
| README, `endpoints` | Pide el dato si no se ha leído nada. Con parte, avisa de cuántos faltan. |

La web lo decide por su cuenta (`unreadCode` y `unreadText`, en `project/summary.ts`). Si ha fallado código que no es de pruebas, leer las pruebas no cuenta. El aviso nombra los lenguajes cuya gramática no cargó y sale en Resumen, Referencia, Cobertura y los diagramas vacíos (salvo el de entidades).

## Generador de README
Está en `generators/readme`. No importa `fflate`. Los requisitos y los límites conocidos están en `docs/specs/fase-2/2.2-generador-de-readme.md`. La web lo enseña, y lo compara y une con el README existente (ver «Editor de README»).

| Archivo | Qué hace |
|---|---|
| `build.ts` | `buildReadme` y `renderReadme`: las plantillas, el orden y qué entra. |
| `draft.ts` | Una sección mientras se escribe: bloques, datos con origen, pendientes y tope de 50 por lista. |
| `folders.ts` | Agrupa por carpeta lo que se ejecuta en ella. |
| `intro.ts` | Título y descripción, licencia y las secciones que se escriben a mano (`demo` y `decisions`). |
| `technology.ts` | `stack` y `requirements`. |
| `commands.ts` | `install`, `usage` y `tests`, y el gestor de Node de cada carpeta. |
| `project-shape.ts` | `environment`, `docker`, `endpoints` y `structure`. |
| `merge.ts` | `mergeReadme` y `renderMerge`. |
| `scan.ts` | Títulos del README existente y si queda algo sin cerrar. |
| `titles.ts` | Lista cerrada de títulos conocidos, en español e inglés. |
| `texts.ts`, `types.ts` | Textos en español y tipos. |

### Plantillas y secciones
`buildReadme(model, template)` devuelve siempre las trece secciones: primero las de la plantilla, en su orden, y después el resto. `included` dice cuáles entran.

| Plantilla | Secciones, en orden |
|---|---|
| `essential` | `intro`, `requirements`, `install`, `environment`, `usage`, `license` |
| `complete` | `intro`, `stack`, `requirements`, `install`, `environment`, `usage`, `docker`, `tests`, `endpoints`, `structure`, `license` |
| `portfolio` | `intro`, `demo`, `stack`, `decisions`, `requirements`, `install`, `usage`, `tests`, `structure`, `license` |

- Una sección de la plantilla entra si tiene datos. `intro`, `demo`, `decisions`, `install`, `usage` y `license` entran también sin ellos.
- `state` es `ready`, `pending` (falta algo) o `empty` (ningún dato).
- `data` lleva cada dato del proyecto que se ve, con sus orígenes. La excepción es el título sin nombre conocido: usa el nombre con el que se abrió el proyecto.
- `renderReadme` une los bloques que se le den, con una línea en blanco entre ellos y `\n` al final.

### Pendientes y conflictos
- Lo que falta sale como `> **Pendiente:** …` y también en `pending`.
- Un conflicto de nombre, descripción o licencia enseña todos los valores, cada uno con su archivo, y pide elegir. En las listas, cada valor lleva su archivo.
- Sin scripts y sin ningún manifiesto del que se sepan leer, `usage` lo dice así, y no que ha mirado en un archivo que no existe (`commands.ts`).
- `endpoints` deja fuera los de carpetas de datos de prueba y los de carpetas de ejemplo u ocultas de la raíz (`model/conventions.ts`).

### Unir con un README existente
`mergeReadme(existing, sections)` devuelve entradas en orden. Cada una lleva un trozo existente, una sección generada o las dos, y su elección por defecto. `renderMerge(entries, choices?)` escribe el resultado.

- El README se corta por los títulos de sección (`##`, o `#` si hay varios) y superiores. Los trozos, seguidos, son el original exacto.
- Cada trozo se empareja con una sección por su título (`titles.ts`). Si el tema ya se trata en otro trozo, la generada no se añade y `coveredBy` dice dónde.
- Por defecto se añaden solo las secciones con algún dato que faltan. La licencia va al final.
- Lo escrito no cambia porque cada trozo es un recorte del original y se copia tal cual. Los saltos y separadores forman parte de lo añadido. Solo la elección `generated` sustituye un trozo.
- Lo añadido no cae dentro de una valla, un comentario o un `<details>` sin cerrar: va antes de ese trozo. Un `\<!--` escapado no abre un comentario.

### `markdown-it`
`scan.ts` usa solo su lectura de bloques, con las tablas activadas, para encontrar títulos y lo que queda abierto. No pinta HTML. Se crea al unir el primer README, no al importar el motor. Dentro de citas anidadas no sigue leyendo, por tiempo.

## Grafos
Están en `generators/diagrams`. De fuera de `generators` solo importan `model/` y, para colocar, `@dagrejs/dagre`. Los requisitos están en `docs/specs/fase-2/2.5-grafos.md` y, el de entidades, en `docs/specs/fase-2/2.6-entidad-relacion.md`. La web enseña los cinco (ver «Pantalla de diagramas»).

`buildDiagram(model, request)` devuelve un `DiagramGraph`. No cambia el modelo y la misma petición da lo mismo. `cyclesOf(model, tests)` da los ciclos de imports, de mayor a menor.

| Archivo | Qué hace |
|---|---|
| `build.ts` | `buildDiagram`: reparte según `request.kind`. |
| `dependencies.ts`, `classes.ts`, `calls.ts`, `architecture.ts`, `entities.ts` | Un grafo cada uno: ponen sus cajas y sus líneas. |
| `graph.ts` | Lo común: junta líneas, cierra carpetas, recorta y cuenta lo que no se ve. |
| `folder-tree.ts` | Las carpetas que hacen de grupo. |
| `cycles.ts` | Componentes fuertemente conexos (Tarjan, sin recursión) y `cyclesOf`. |
| `scope.ts` | Qué módulos entran: carpeta pedida y archivos de prueba. |
| `externals.ts` | El nombre del paquete de un import de fuera. |
| `key-map.ts` | Un `Map` para textos muy largos. |
| `types.ts`, `texts.ts` | Peticiones, tope y las palabras en español. |

### Qué es cada grafo
| `kind` | Cajas | Líneas |
|---|---|---|
| `dependencies` | Módulos y, con `external`, paquetes. | Imports resueltos. `inCycle` marca las de un ciclo. |
| `classes` | Clases, interfaces, `struct`, `record` y enumeraciones, con sus miembros. Con `related`, solo las que tienen relación. | `extends` e `implements`. |
| `calls` | Lo alcanzado desde `from`, con `depth` de 1 a 4, según `direction`. | Llamadas e instanciaciones. Con `possible: false`, sin las `ambiguous`. |
| `architecture` | Partes del proyecto y, en un grupo aparte, servicios de Docker. | Imports entre partes, con cuántos son. |
| `entities` | Tablas, con sus campos. | Relaciones. `kind` es la cardinalidad y `label`, sus campos. |

- Sin `tests`, los archivos de prueba no entran. `dependencies`, `classes` y `entities` se pueden limitar a una carpeta.
- Clases: `Result` y `Result<T>` llevan cada una su nombre; la de más parámetros se titula `Result<T>`.
- Paquetes: en C#, todo lo que cuelga de `System` es una sola caja `System` (`platformNamespace`, en `model/conventions.ts`). En los demás lenguajes el nombre no cambia.
- Entidades: cada campo es `nombre: tipo`, con `PK` y `FK` detrás. Salen 20 por caja y cuántos faltan. Cada relación es una línea, también dos entre las mismas tablas. En muchos a muchos, `label` es `null`. Se agrupa por la carpeta del esquema (la raíz queda sin grupo). Un esquema no cuenta como prueba por su nombre de archivo, sí por su carpeta.
- Ciclos: se calculan antes de agrupar, con los imports que no son `ambiguous`. Los ciclos entre partes no se marcan.
- Llamadas: las sobrecargas son una caja, pero cada función `_` de Python tiene la suya. Quien instancia una clase cuenta como quien llama a su constructor.
- Arquitectura: una parte es cada carpeta con manifiesto de proyecto y código. Si no hay más de una, cada carpeta de primer nivel con código (o de `src`, si todo está ahí). Sin `tests`, las carpetas de ejemplos y de datos de prueba no entran. Cada parte lleva en `rows` lenguajes, módulos, endpoints y tablas; lo que está a cero no sale.

### Contrato de cajas y líneas
`DiagramGraph` está en `model/output.ts`.
- Caja (`nodes`): `id`, `label`, `rows`, `groupId`, `ref`, `weight`, `type` y `path` (o `null`).
- Grupo (`groups`): `id`, `label` y `collapsed`. Un grupo cerrado sale además en `nodes`, con el mismo `id` y `type: "folder"`.
- Línea (`edges`): une dos cajas presentes. Lleva `kind`, `confidence`, `inCycle`, `weight` (cuántas relaciones representa) y `label` (lo que se escribe en ella; `null` fuera de `entities`). Las repetidas se juntan, salvo en `entities`; al juntarse queda la certeza más segura. Una relación `ambiguous` da una línea a cada destino.
- El `label` de una caja no se recorta. En `entities`, las filas y el `label` de una línea se cortan a 80 caracteres.

### Tope y grupos
- Nunca hay más de 150 cajas a la vista (`MAX_DIAGRAM_NODES`), contando los grupos cerrados.
- Si no caben, se cierran las carpetas más hondas primero. Una caja cerrada lleva en `weight` cuántas cajas tiene dentro.
- `groups` de la petición abre o cierra un grupo por su `id`. Si lo abierto no cabe, se cierran otros; si aún no cabe, se recorta, primero por distancia y por conexiones.
- Las llamadas no cierran carpetas solas: se quedan las más cercanas al origen, y el origen está siempre.
- La arquitectura solo agrupa por carpeta si hay más de 150 partes, y no admite abrir ni cerrar.

### `omitted`
- `omitted.nodes`: cajas que cumplen los filtros y no se ven como caja propia, también las de dentro de un grupo cerrado. A la vista más ocultas es el total.
- `omitted.edges`: líneas sin línea propia. Una línea junta, que toca un grupo cerrado, se ve pero no cuenta como propia.

### Topes propios
| Constante | Valor |
|---|---|
| `MAX_DIAGRAM_NODES` (`types.ts`) | 150 cajas |
| `MAX_KEPT_CLOSED` (`graph.ts`) | 100 huecos guardados a carpetas cerradas al recortar |
| `MAX_MEMBERS` (`classes.ts`) | 12 miembros por caja; después, cuántos faltan |
| `MAX_ROW` (`classes.ts`) | 80 caracteres por miembro |

Las líneas no tienen tope propio.

### `key-map.ts`
Por encima de 16.383 caracteres, V8 usa la longitud como hash. En un `Map`, miles de rutas así e igual de largas chocan todas, y buscar se vuelve cuadrático. `KeyMap` busca las claves largas a trozos.

## Colocación y formatos
Del `DiagramGraph` salen las posiciones (`DiagramLayout`), un SVG y un Mermaid. Los requisitos y los límites conocidos están en `docs/specs/fase-2/2.7-colocacion-y-formatos.md`. La web usa las posiciones y la escena, y descarga el SVG y el Mermaid (ver «Pantalla de diagramas»).

| Archivo de `generators/diagrams` | Qué hace |
|---|---|
| `label.ts` | Cuenta celdas y corta textos por en medio con `…`. `fitLabel` deja 48 celdas. |
| `box.ts` | Lo que se escribe en cada caja y línea, y lo que ocupa. |
| `nesting.ts` | Qué grupo va dentro de cuál, por la ruta de su `id`. |
| `layout.ts` | `layoutDiagram`: posiciones y tamaños. |
| `route.ts` | Desvía una línea para que no cruce cajas. |
| `scene.ts` | `diagramScene`: todo lo que se pinta. |
| `svg.ts` | `renderSvg`. |
| `mermaid.ts` | `renderMermaid`. |

El motor no mide letras: cuenta celdas de una monoespaciada, y por exceso.

### Cómo se coloca
- Cada grupo abierto se coloca por separado con dagre, de dentro afuera. En el de fuera es una caja más. Así dos grupos no se pisan. No se usa el modo `compound` de dagre, que lanza con diagramas grandes.
- Los diagramas de clases van de abajo arriba; los demás, de izquierda a derecha.
- Una línea se coloca donde se juntan sus dos cajas y luego llega hasta ellas. Si cruza una caja, `route.ts` la rodea, con 16 desvíos por línea como mucho.
- Una línea de una caja a sí misma sale por arriba y vuelve.
- dagre coloca 1.000 líneas como mucho (`MAX_ROUTED_EDGES`), repartidas por todo el grafo. Las demás van rectas y pueden pasar por detrás de una caja. Sin el tope, 22.350 líneas agotaban 2 GB de memoria.
- Una línea hacia una caja que no está no se pinta.

### `diagramScene`
Devuelve cajas con sus textos, grupos, líneas con su recorrido, puntas, trazo y texto, leyenda y tamaño total, sin colores ni marcado. Existe para que el SVG y el lienzo de la web pinten lo mismo sin repetir las decisiones.

- La línea discontinua es para toda relación que no es `exact`: las deducidas (`inferred`) y las de varios destinos (`ambiguous`). La leyenda dice «posible».
- `diagramScene`, `renderSvg` y `renderMermaid` admiten `origin`, la caja de la función de partida. La leyenda dice «Doble borde: la función de partida.»; el SVG (y el PNG, que sale de él) le pone doble borde.

### SVG
- `renderSvg(graph, layout, { theme, title, origin? })` da un documento autónomo: sin nada de fuera, sin estilos y sin identificadores.
- Tema claro u oscuro, con fondo propio. Letra `monospace`.
- Lleva `title` y `desc`. Cada caja lleva además un `title` con sus textos sin cortar.
- Lo que no cabe en su caja se recorta.
- Todo texto del proyecto va escapado y sin los caracteres que XML prohíbe.

### Mermaid
- `flowchart` para dependencias, llamadas y arquitectura, `classDiagram` para clases y `erDiagram` para entidades.
- Lo que no es `exact` va discontinuo. Con `renderMermaid(graph, { origin })`, la función de partida lleva otra forma (`[[…]]`) y las palabras «función de partida».
- Los identificadores son propios (`n1`, `n2`…). De cada texto solo quedan tal cual letras, números y unos pocos signos; el resto va como `#código;`. También la palabra `direction` seguida de un sentido, que Mermaid tomaría por una orden.
- Los grupos solo salen en `flowchart`. Lo omitido va en un comentario `%%`.
- Mermaid no lee más de 50.000 caracteres (`LIMIT`). Si no cabe, primero se quitan las filas y después se acortan los nombres a 16 celdas. Si aun así no cabe, sale entero con un aviso. Nunca se quitan cajas ni líneas.
- Desde 500 líneas (`MANY_LINES`) avisa: las versiones anteriores a Mermaid 13 no lo pintan.
- Las pruebas lo leen con `mermaid` 13.0.0, que es dependencia de desarrollo y no puede entrar en `src`.

## Modelo
Los tipos y sus requisitos están en `docs/specs/fase-1/1.1-modelo-y-contratos.md` y en el código de `packages/engine/src/model`.

| Archivo | Qué hay |
|---|---|
| `project.ts` | `ProjectModel` y lo que contiene, y `MODEL_VERSION` (1). JSON sin código fuente. Lo que falta es `null`. |
| `input.ts` | La entrada (`ProjectInput`, `BinarySource`) y el inventario previo al análisis. |
| `output.ts` | `StoredProject` (modelo y texto de los archivos), `SourceStore`, comentarios, grafos, colocación y opciones de exportación. |
| `ids.ts` | `moduleId` y `symbolId`. |
| `conventions.ts` | Convenciones comunes del análisis y los generadores: carpetas de ejemplo, de prueba y ocultas, archivos de ejemplo de `.env`, gestores de Node, nombres de los lenguajes y carpetas de migraciones y de esquema. |
| `paths.ts` | `isSafePath`: qué ruta es relativa y segura. |
| `schema.ts` | Esquema de `zod` del proyecto guardado. |
| `references.ts` | Comprobaciones entre datos que el esquema no ve. |
| `stored-project.ts` | `readStoredProject`. |

Dos campos son opcionales, y un proyecto guardado sin ellos vale:
- `onDemand`, en un servicio de `facts.docker`: `docker compose up` no lo arranca si no se pide.
- `sought`, en un dato que falta: `lookedIn` son los nombres que se buscan, no archivos en los que se haya mirado.

Son contratos. El adaptador saca la parte de cada archivo (`FileExtraction`), el enlazador las une (`LinkResult`) y `analyzeProject` monta el `ProjectModel`.

### Identificadores
- Módulo: `m:ruta`. Símbolo: `s:ruta#nombreCualificado~n`.
- `n` empieza en 0 y cuenta los símbolos del archivo con el mismo `qualifiedName`, en orden de aparición. `createSymbolIds(path)` devuelve una función que la lleva: se llama una vez por símbolo, en orden. `symbolId` sigue aceptando la `n` a mano.
- En la ruta y el nombre, `%`, `#` y `~` se escriben `%25`, `%23` y `%7E`.
- Un identificador se compara. No se trocea para sacar la ruta.

### Proyecto guardado
`readStoredProject(value: unknown)` no lanza. Devuelve `{ ok: true, project }`, con una copia comprobada, o `{ ok: false, reason }`:
- `version`: `model.modelVersion` es un número distinto del actual. Se mira antes que el resto.
- `invalid`: cualquier otro fallo. El motivo no lleva datos del proyecto.

Comprueba:
- Forma exacta: ningún campo de más ni de menos, tipos correctos y listas sin huecos.
- Los campos de ruta son relativos, con `/` y sin unidad de Windows, NUL ni tramos vacíos, `.` o `..`.
- Sin repetidos: rutas de archivos, de textos y de módulos, e identificadores de módulos y símbolos.
- Las rutas citadas (textos, módulos, orígenes, diagnósticos y README existente) están en `model.files`.
- Todo lo referido existe: módulos, símbolos, padres y destinos.
- Un símbolo y su padre son del mismo módulo, y `symbolIds` solo tiene símbolos propios. `exports` puede apuntar a otro módulo.
- Ningún símbolo es antepasado de sí mismo.
- Una relación tiene un destino, o varios si es `ambiguous`.
- Un dato `found` tiene al menos un origen y un `conflict`, al menos dos opciones.

`schema.ts` compara en los tipos lo que infiere `zod` con `StoredProject`. Si dejan de coincidir, falla `pnpm typecheck`.

### `zod` sin JIT
La CSP del worker no permite `eval`, y `zod` lo prueba para compilar sus esquemas. `schema.ts` llama a `z.config({ jitless: true })` antes de crear ninguno, porque `zod` lo decide al crearlos. `test/no-eval.test.ts` lo comprueba.

## Contratos
- `protocol.ts`: `EngineRequest`, `EngineEvent`, `EngineResult` y `EngineErrorCode`. Son solo tipos: el motor no tiene worker. La web lo pone (ver «Worker»).
- `adapters/types.ts`: `LanguageAdapter` y lo que entrega sin enlazar (`FileExtraction`, `RawImport`, `RawReference`, `RawMount`, `ProjectIndex`, `ImportResolution`).
  - `ProjectFiles` es un tipo aparte de `ExtractInput`, con `has`. Solo lo mira Python, para saber qué carpetas son paquetes.
  - `RawReference.builtinName`: el método se llama como uno de los tipos integrados (`map`, `get`…). Sin saber de quién es, el nombre no dice nada (R8 de la 1.4).
  - `ImportResolution` puede ser `modules`, `external`, `unresolved` o `exhausted`. `exhausted` significa que se agotó el tope antes de saberlo. `external` puede llevar `name`, para enseñar lo que no tiene paquete. `modules` sin ninguno es una carpeta sin archivo al que apuntar.
  - Los campos opcionales que añadieron la 3.2 y la 3.4 están en «Campos opcionales del contrato» y «Nombres por espacio de nombres: `scoped`», en «Enlazador».
  - `HasUnits.unitOf` dice a qué proyecto pertenece un archivo y qué se abre en todos los de ese proyecto (solo C#).
  - `ProjectIndex.has` dice si un archivo está en el proyecto, e `isAnalyzed`, si además se analiza. Con eso se prefiere la fuente a lo compilado.

## Adaptadores
Sacan de un árbol lo que declara y usa un archivo, y dicen a qué apunta cada import. Los requisitos están en `docs/specs/fase-1/1.3-adaptador-typescript-simbolos.md`, `docs/specs/fase-1/1.4-enlazador-y-relaciones.md`, `docs/specs/fase-3/3.1-python-simbolos.md`, `docs/specs/fase-3/3.2-python-relaciones-y-endpoints.md`, `docs/specs/fase-3/3.3-csharp-simbolos.md` y `docs/specs/fase-3/3.4-csharp-relaciones-y-endpoints.md`. Las marcas de Sphinx, en `docs/specs/fase-3/3.5-lenguajes-en-la-web.md`.

### Registro
- `registry.ts` define `SymbolAdapter`: `LanguageAdapter` sin `renderDoc` (planeado en la 4.4). Tiene `id`, `label`, `extensions`, `grammarFor`, `extract` y `resolveImport`. Admite además dos campos opcionales (`adapters/types.ts`): `prepare` (`PreparesSource`), que cambia el texto antes de analizarlo sin mover posiciones, y `extendedSecrets` (`ExtendedSecrets`), y `unitOf` (`HasUnits`).
- `languageAdapters` es la lista: `typescript`, `javascript`, `python` y `csharp`. Sirve como `SourceLanguage[]` en `openInput`. Añadir un lenguaje es añadir una línea.
- `typescript` cubre `.ts`, `.tsx`, `.mts` y `.cts` (`.tsx` usa la gramática `tsx`). `javascript` cubre `.js`, `.jsx`, `.mjs` y `.cjs`.
- Los dos comparten el código. Solo `javascript` entiende CommonJS y usa los tipos del JSDoc cuando el código no los escribe.
- `python` cubre `.py` y `.pyi`, con la gramática `python`.
- `csharp` cubre `.cs`, con la gramática `csharp`.

### Lo común: `adapters/shared`
| Archivo | Qué hace |
|---|---|
| `names.ts` | Topes de símbolos, niveles y errores por función, cada cuánto se mira la señal y el nombre cualificado. |
| `source.ts` | Nodos, posiciones y firmas en una línea. |
| `hash.ts` | El resumen y cómo se monta `hashText` con los símbolos anidados. |
| `result.ts` | Cuántos símbolos y exportaciones caben, líneas del archivo y el aviso `limit-reached`. |
| `size.ts` | Bytes UTF-8 del JSON y cuántos elementos caben. |
| `route-path.ts` | Junta los trozos y constantes de una ruta y la normaliza. Lo usan TypeScript y Python. |
| `strip.ts` | El código sin sus comentarios de documentación, para `hashText`. Lo usan TypeScript y C#. |

### Python (`adapters/python`)
| Archivo | Qué hace |
|---|---|
| `adapter.ts` | El adaptador. |
| `extract.ts` | `extractFile`: une el resto y saca el espacio de nombres. |
| `usage.ts` | Apunta imports, usos, ámbitos y llamadas de rutas. |
| `scopes.ts` | Qué se sabe de cada nombre: `meaningOf`. |
| `annotations.ts` | De qué tipo dice el código que es algo. |
| `references.ts` | Da la forma final a imports, llamadas y bases. |
| `builtins.ts` | Nombres y métodos integrados de Python. |
| `resolve-import.ts` | `resolveImport`: a qué archivo o paquete apunta un import. |
| `roots.ts` | Desde qué carpetas se busca un import absoluto. |
| `stdlib.ts` | Los módulos de la biblioteca estándar de Python 3.14.5. |
| `endpoints.ts` | Rutas, enrutadores y montajes de FastAPI, Flask y Django. |
| `scan.ts` | Una pasada con cursor y sin recursión: comentarios, errores, sangrías, complejidad, `raise`, `yield` y usos de `__all__`. |
| `declarations.ts` | Qué declara el archivo, desde una pila. |
| `callable.ts` | Parámetros, decoradores y modificadores, como texto del código. |
| `context.ts` | Lo que se junta de un archivo y cómo se aplica un docstring a un símbolo. |
| `docstring.ts` | Qué cadena es un docstring y su texto, sin comillas ni sangría. |
| `doc-format.ts` | Los estilos de docstring. |
| `sphinx.ts` | Las marcas de Sphinx de un docstring. |
| `exports.ts` | Qué se exporta. |
| `hash-text.ts` | Calcula `hashText`. |

#### Imports
Sale un import por cada `import` y `from … import`, esté donde esté. Dentro de `if TYPE_CHECKING` es solo de tipo.

- **Relativos:** desde la carpeta del archivo. Subir por encima de la raíz del proyecto es `unresolved`.
- **Absolutos:** se prueban estas raíces, en orden, y vale la primera que lo tiene:
  1. La carpeta que contiene el paquete más externo del archivo (la suya si no está en ninguno).
  2. Las carpetas `src` de su carpeta y de las de encima.
  3. Las que declara el `pyproject.toml` más cercano (setuptools, Poetry, Hatch, pytest, PDM, maturin, uv, pyright y mypy).
  4. La del punto 1 y las de encima, hasta la raíz del proyecto.
- En cada raíz se prueba `x/__init__.py`, `x.py`, `x/__init__.pyi` y `x.pyi`. Un paquete sin `__init__.py` también vale.
- Si el primer paquete de un nombre con puntos existe y le falta el resto, no se sigue con otras raíces.
- Si no está, se mira en las raíces de los demás `pyproject.toml`: solo vale si lo tiene una nada más.
- Si no está en ninguna, es externo, con su primer nombre como paquete. Es `unresolved` si ese nombre es un archivo o un paquete del proyecto. Una carpeta sin `__init__.py` no tapa a un paquete instalado.
- La biblioteca estándar no tiene paquete y se enseña con su primer nombre (`os.path` es `os`). Un archivo del proyecto solo la tapa desde las raíces que Python tendría en su ruta.
- `from a import b`: si `a` no declara `b` y existe el módulo `a.b`, el import es de ese módulo.
- `from x import *` sale con `local: "*"`.

#### Qué es un nombre: `meaningOf`
Llamadas, tipos, bases, constantes de ruta, enrutadores y decoradores preguntan lo mismo a `meaningOf` (`scopes.ts`) antes de dar algo por bueno.

| Respuesta | Qué es |
|---|---|
| `global` | No es del archivo: un integrado o algo traído con `*`. |
| `module` | Declarado o asignado en el módulo. |
| `import` | Solo lo trae un import y nada lo cambia. |
| `local` | De una función o del cuerpo de una clase. |
| `unsafe` | Algo lo tapa y no se sabe de quién es. De ahí no sale relación. |

#### Llamadas, tipos y herencia
- Llamar a una función o método es `calls`; a una clase, `instantiates`. Un decorador del proyecto también es una llamada.
- `self.f()` y `cls.f()` son la propia clase, con lo heredado y lo `static`. `super().f()`, la de encima. Si la clase se asigna `self.f`, la relación no pasa de `inferred`.
- **Tipos escritos:** `x.f()` se busca en la clase de `x` si el código la dice: parámetro o variable anotados (`Repo`, `Repo | None`, `Optional[Repo]`, también entre comillas), `x = Repo(…)` si no se le asigna otra cosa, y `self.x` si todo lo que se le asigna dice lo mismo (`None` aparte). Con otra unión, `Any` o `Self`, no se sabe.
- Sin saber de quién es, se busca por el nombre del método, salvo que sea uno de los integrados (`append`, `get`, `join`…).
- **Herencia:** cada base es `extends`, sin `metaclass=` ni lo de `Generic[T]`. Una base que no se sabe cuál es conserva su sitio entre las demás: lo hallado detrás de ella es `inferred`.
- Se puede importar lo que el módulo no exporta, y la relación es segura.

#### Endpoints
Solo cuenta lo que se ve que viene del marco. Lo de un objeto importado del proyecto lo decide el enlazador.

- **`def register(app)`:** lo que se declara sobre un parámetro sale si se ve quién llama a la función con la aplicación, y sale probable. Si no se ve, o es un método, sale el aviso `unread-routes`. Solo se sigue el primer parámetro de una función de primer nivel, pasado en su posición; con los demás solo queda el aviso. Sin importar un marco en ese archivo, solo cuenta lo que tiene forma de ruta.
- Con dos `def` del mismo nombre en las ramas de un `if`, o con un alias de un nombre con dos valores, no sale segura.
- `mount("/admin", make_admin(api))` no repite las rutas de `api` si ya está montado en otro sitio.
- En Flask, una vista que llega por otro módulo o por otro nombre no da `GET` por segura. Límite: una vista importada que no se resuelve y se registra sin `methods` sale probable.

| Marco | Qué se entiende |
|---|---|
| FastAPI | `@app.get` y demás verbos, `api_route`, `websocket`, lo mismo sin decorador (`app.get("/x")(f)`), `add_api_route`, `add_api_websocket_route`, `APIRouter(prefix=…)`, `include_router` y `mount`. |
| Flask | `route` (sin `methods`, `GET`), `get` y compañía, `add_url_rule`, `Blueprint(url_prefix=…)` y `register_blueprint`. El `url_prefix` del registro sustituye al del `Blueprint`. |
| Django | `path`, `re_path` y `url` en `urlpatterns`, con `include`. El método lo dicen `require_GET`, `require_POST`, `require_safe`, `require_http_methods`, `api_view` o los verbos de la clase de vista, propios y heredados. Si no, `ANY`. |

- `{id}`, `<int:id>` y `<id>` salen como `:id`; los de tipo `path`, como `*nombre`.
- La ruta es `inferred`, entre otros casos, si no se lee entera, si `methods` no se lee, si `**opciones` puede traer lo que falta, si el objeto recibe además otra cosa o si no se sabe qué atiende una vista.
- `websocket` y `add_api_websocket_route` dan el método `WEBSOCKET`.
- `add_api_route` sin `methods`, o con `None`, es `GET`. Sin la función no hay ruta.
- **Enrutador en `self`** (solo FastAPI): `self.router = APIRouter()` o `FastAPI()`, con sus rutas en la misma clase. Hay uno por clase y atributo. `self.leer` es el método que atiende. Con `APIRouter` la ruta sale `inferred` y solo con su prefijo: no se sigue dónde se monta.
- En un objeto de otro archivo, `add_api_route` y `websocket` llevan `requiredFramework: "fastapi"` (ver «Endpoints», más abajo).
- `trace`, `websocket_route` y `add_websocket_route` no salen.
- Los límites están en `docs/specs/fase-3/3.7-rutas-de-fastapi-que-faltan.md`.

#### Qué es un símbolo
| En el código | `kind` |
|---|---|
| `def` y `async def` de primer nivel; `x = lambda …` | `function` |
| `class` | `class`; `enum` si hereda de `Enum`, `IntEnum`, `StrEnum`, `Flag` o `IntFlag`; `interface` si hereda de `Protocol` |
| `def` dentro de una clase; `__init__` | `method`; `constructor` |
| `@property`, `@cached_property` y sus `setter` | `property`, una sola vez |
| Asignación o anotación en una clase; valores de un `enum` | `field`; `enum-member` |
| `self.x = …` en `__init__`, si no está en el cuerpo | `field` |
| Asignación de primer nivel en mayúsculas o `Final`; las demás | `constant`; `variable` |
| `type X = …`, `TypeAlias`, `NewType` y `TypeVar` | `type-alias` |

- Lo de un `if`, `try` o `with` de primer nivel cuenta como de primer nivel. No cuentan lo de `if __name__ == "__main__"` ni lo de dentro de una función.
- Cada `@overload` es un símbolo. Una variable asignada varias veces sale una vez.
- Los parámetros van sin `self` ni `cls`. `*args` y `**kwargs` llevan `rest`.

#### Visibilidad y exportados
- Un nombre con `_` delante es `private`; `__x__` es `public`. En un módulo o carpeta con `_` delante, lo demás es `internal`.
- Con un `__all__` que se entiende (lista o tupla de cadenas, `+=`, `append` y `extend` con literales), se exporta lo que dice.
- Sin `__all__`, o si no se entiende (lo cambia un bucle o una función, o dos ramas), se exporta lo público de primer nivel que no empieza por `_`.
- Un `__init__.py` sin `__all__`, fuera de carpetas privadas, exporta además lo de `from .x import y`, con su `from`.
- Un miembro sale exportado si su clase lo está y es público.

#### Docstrings
- Es la primera cadena del cuerpo, con prefijo `r`, `u` o ninguno. También la que va justo debajo de una variable o un campo. Un comentario `#` no documenta.
- Se entienden cuatro estilos: Google, NumPy, reST (`:param`) y Epytext (`@param`). Lo que no se reconoce se queda en la descripción.
- En Google, una entrada que no es una lista de nombres (`width, height in pixels: …`), detrás de otro parámetro, es una fila propia.
- Las líneas `>>>` son un ejemplo.
- El tipo del docstring solo se usa si el código no lo lleva. Si el código dice otro, se conserva en el texto.
- Del docstring de un módulo no se separan secciones: solo resumen y descripción.
- Cambiar un docstring no cambia `hashText`.
- Las marcas de Sphinx no se ven en crudo. `` :class:`~a.B` `` sale como `B` en formato de código y `` :ref:`texto <destino>` ``, como «texto». En nombres y tipos se quita la marca sin formato.
- No se tocan los ejemplos (vallas, `>>>`, bloques tras `::`, secciones `Examples` y directivas de código), un rol desconocido ni una marca vacía o sin cerrar.
- Un proyecto guardado antes conserva las marcas hasta volver a analizarlo.

#### Espacio de nombres
Son las carpetas seguidas hacia arriba que tienen `__init__.py`, unidas con puntos (`app.api`). Sin ninguna, `null`. `analyzeProject` lo permite al pasar `has` con las rutas del inventario. No se miran más de 100 niveles. Un `__init__.py` se llama como su carpeta.

### C# (`adapters/csharp`)
Saca símbolos, comentarios XML, `using`, herencia, llamadas, los tipos que se nombran y lo que declara rutas. Quién es cada nombre lo decide el enlazador (ver «Nombres por espacio de nombres: `scoped`»).

| Archivo | Qué hace |
|---|---|
| `adapter.ts` | El adaptador. |
| `extract.ts` | `extractFile`: une el resto, decide qué se exporta y calcula `hashText`. |
| `usage.ts` | Segunda pasada por el árbol, sin recursión: `using`, herencia, llamadas, tipos nombrados y clases que pueden atender rutas. |
| `locals.ts` | Variables y parámetros de cada ámbito, con su tipo escrito. |
| `nodes.ts` | Lectura de nombres y tipos del árbol. |
| `builtins.ts` | Los métodos de los tipos de .NET y de LINQ. |
| `projects.ts` | Lee los `.csproj` y `Directory.Build.props`. `unitOf` y `resolveImport`. |
| `attributes.ts` | Atributos de controladores y acciones. |
| `minimal.ts` | Minimal APIs. |
| `strings.ts` | Las cadenas que pueden ser una ruta. |
| `prepare.ts` | Las directivas y marcas de conflicto, y qué líneas se borran antes de analizar. |
| `scan.ts` | Una pasada con cursor y sin recursión: comentarios, atributos, errores, complejidad, `throw new` y `yield`. |
| `declarations.ts` | Qué declara el archivo, desde una pila. |
| `callable.ts` | Parámetros, atributos, modificadores y visibilidad. |
| `context.ts` | Lo que se junta de un archivo y el comentario de cada símbolo. |
| `comments.ts` | Qué comentario es de cada símbolo y el mensaje de `[Obsolete]`. |
| `xml-doc.ts` | Lee el XML de un comentario. |

#### Qué es un símbolo
| En el código | `kind` |
|---|---|
| `class`, `interface`, `struct`, `enum`, `delegate` | el suyo |
| `record`, `record struct` | `record` |
| Método, operador, conversión y destructor | `method` |
| Constructor, también el principal (`class A(int x)`, en clases y `struct`) | `constructor` |
| Propiedad, indexador y parámetros de un `record` | `property` |
| Campo, uno por nombre; `const` | `field`; `constant` |
| `event`; valores de un `enum` | `event`; `enum-member` |
| Función local entre las sentencias de primer nivel | `function` |

- Los tipos anidados salen con su padre. Lo de dentro de un método, no. Los miembros de un bloque `extension` cuelgan de su clase.
- Un `namespace` no es un símbolo. El del módulo es el del primer tipo. Los nombres cualificados lo llevan solo si hay tipos en varios.
- Visibilidad sin escribir: `internal` en un tipo de primer nivel, `private` en un miembro y `public` en interfaces y `enum`. `private protected` y `file` cuentan como `private`; `protected internal`, como `protected`.
- En un tipo `partial`, la parte que no escribe visibilidad toma la de las que la escriben, y se vuelve a decidir qué se exporta. Si dos se contradicen, la menos visible. Lo hace el enlazador (`linking/parts.ts`).
- Se exporta lo público cuyo contenedor se exporta, y lo `protected` de un tipo exportado no `sealed`. `module.exports` lleva los tipos públicos de primer nivel.
- La firma va en una línea, sin atributos, comentarios, directivas, cuerpo ni valor. La de una propiedad lleva sus accesos.
- Los atributos son los `decorators`. `params` es `rest`. Un `yield` marca `generator`.
- La complejidad de un método incluye la de sus lambdas y funciones locales. Sus `throw new` y su `yield`, no.

#### Antes de analizar: `#if`
La gramática, ante un `#if` con `#else`, solo lee la primera rama. `prepare` cambia por espacios las líneas de directiva para que se lean todas. Solo lo hace si es seguro:
- El `#if` empieza donde puede empezar un miembro, una sentencia o un elemento de lista.
- Cada rama es un trozo completo: paréntesis, corchetes y llaves cerrados, acaba como tal y no empieza continuando lo anterior.
- Lo que sigue a `#endif` no continúa la última rama.

Si no se juntan, sale lo que lea la gramática, sin aviso. Las marcas de conflicto de Git también se borran y siguen contando como error.

#### Comentarios XML
- Son las líneas `///` seguidas, o un `/** */`, delante del símbolo o de sus atributos.
- `summary` es el resumen y `remarks`, la descripción. `param`, `returns` o `value`, `exception` (con su `cref`) y `example` van a su campo. `typeparam` y lo demás, a `tags`.
- `see`, `paramref`, `c`, `code`, `para` y `list` salen como texto con acentos graves, saltos y guiones. Las entidades que no existen se quedan como están.
- En un `<example>` de primer nivel, el `<code>` va a los ejemplos y el texto que lo acompaña, a la descripción. Dentro de otra sección, se queda en ella.
- Con una etiqueta conocida sin pareja, el comentario está mal formado: sale entero como texto. Una desconocida sin pareja, como `List<T>`, es texto.
- Más de 16 niveles (`MAX_DEPTH`) no se miran.
- Los `<param>` de una clase o `struct` pasan a su constructor principal.
- Los `<param>` de un `record` llegan además a sus propiedades, y el tipo los conserva. Si la propiedad está escrita aparte, manda su comentario; a una privada o a un campo no se le pone.
- El `<code>` de un elemento de lista queda dentro del elemento.
- `[Obsolete("…")]` rellena `deprecated`.
- Cambiar un comentario XML no cambia `hashText`.

#### Cómo se resuelven los nombres
El adaptador apunta lo escrito. El enlazador (`linking/scoped.ts`) lo busca por este orden y gana lo primero que aparece:
1. Los tipos anidados de la clase en la que se está y de las que la contienen, propios o heredados.
2. El namespace del archivo y los que lo contienen, hasta el global, esté donde esté el archivo. En cada nivel: sus tipos, sus namespaces y los alias y `using` escritos dentro de él.
3. Los alias del archivo y del proyecto.
4. Lo abierto con `using` en el archivo o en todo el proyecto.

- `using static A.B.C;` abre los miembros estáticos de `C`. `global::` busca desde el global.
- Un `global using` vale para todos los archivos de su proyecto: los que cuelgan de la carpeta del `.csproj` más cercano. También valen los `<Using>` de ese `.csproj` y del `Directory.Build.props` más cercano.
- Si un namespace está en dos proyectos, se prefieren los tipos del propio. Si quedan varios, la relación no es segura.
- Las partes de un `partial` son un solo tipo: desde una se ven los miembros de las demás.

#### De quién depende cada archivo
- Hay `imports` hacia un archivo solo si se nombra uno de sus tipos (también en atributos, `typeof`, genéricos o `nameof`). Un `using` de un namespace del proyecto no une nada por sí solo.
- Un `using` de fuera da un import externo, nunca `unresolved-import`. `System` no tiene paquete. El resto toma el `PackageReference` cuyo nombre es el comienzo más largo del namespace; si no hay, `null`.
- Los `.csproj` y `Directory.Build.props` se leen como texto, a mano y con topes. Un valor con entidades o propiedades de MSBuild no se calcula: se descarta.

#### Llamadas y herencia
- Una base del proyecto es `implements` si es una interfaz y el tipo no lo es; si no, `extends`. Una de fuera es `inferred`, y se toma por interfaz si su nombre es `I` y mayúscula.
- `new A()` y `new()` con el tipo escrito delante son `instantiates`. `base(…)` y `this(…)` llaman al constructor.
- `F()` se busca en la clase, lo heredado, las clases que la contienen, las funciones de primer nivel y los `using static`.
- `x.F()` se busca en el tipo escrito de `x`: campo, propiedad, parámetro, variable, `var x = new T()`, `foreach` con tipo o parámetro del constructor principal. Con una interfaz, va a su método.
- El tipo que devuelve un método no se sigue: `Get().Run()` no es seguro.
- Sin saber de quién es, se busca por el nombre, salvo los métodos de `builtins.ts`, y solo entre métodos de C#.
- No se ofrecen los métodos privados de otra clase, y no cuentan para el tope de 10. Se ven desde la misma clase, sus partes y sus anidadas; un `private protected`, también desde las que heredan.
- Un método de extensión del proyecto se encuentra por su nombre si su namespace está abierto.

**Cuándo una llamada es segura (`exact`):** hay un solo destino y no hay ninguna duda. Con de 2 a 10 es `ambiguous`; con más de 10 se enlaza uno como `inferred`. Un método de extensión nunca es `exact`, y con más de 10 no da relación. Restan seguridad, entre otros:
- dos tipos con el mismo nombre, también al pasar por sus miembros;
- lo hallado en una base cuando en medio hay otra de fuera;
- otra firma en una base que admite los mismos argumentos, sin `override`;
- una variable `var` a la que se asigna otra cosa;
- buscar solo por el nombre del método.

#### Endpoints
Los dos salen con `framework: "aspnet"`. Las rutas se normalizan: `{id:int}`, `{id?}` e `{id=1}` son `:id`; `{**ruta}`, `/*ruta`.

**Controladores**
- Clase `public`, no abstracta, no genérica y no anidada, con `[ApiController]` o que hereda de `ControllerBase` o `Controller`, también a través de otra del proyecto. `[NonController]` la quita.
- Atributos y bases solo cuentan si se abre `Microsoft.AspNetCore.Mvc` o van escritos enteros, y si el proyecto no tiene algo propio que se llame igual.
- Ruta: `[Route]` de la clase más la del método. Una del método que empieza por `/` o `~/` sustituye. `[controller]`, `[action]` y `[area]` se cambian por su nombre.
- `[HttpGet]` y compañía y `[AcceptVerbs]` dan el método; con ruta y sin verbo, `ANY`.
- No son acciones las de `[NonAction]`, los métodos estáticos o genéricos ni `ToString`, `GetHashCode`, `Equals` y los filtros de `Controller`.
- Un método sin atributos solo sale si la ruta de la clase lleva `[action]`.
- Sin `[Route]` en ningún sitio, la ruta es convencional: no se publica y sale `limit-reached`, `params.limit: "unread-routes"`. La web dice que hay rutas que no se han podido leer.
- Las acciones y rutas se heredan entre archivos. Un `override` suma los verbos y rutas de su base. Si no se sabe a qué método sustituye, la ruta es `inferred`.
- Como mucho, 64 rutas distintas por clase, con aviso.

**Minimal APIs**
- `MapGet`, `MapPost`, `MapPut`, `MapDelete`, `MapPatch`, `MapMethods` y `MapGroup` en varios niveles. `app.Map(...)` no cuenta.
- Los grupos de `app.NewVersionedApi(…)` son rutas, también pasados a un método de extensión. Sobre algo que no es la aplicación no salen. La versión escrita en la ruta se deja como está y la que no, no se inventa.
- Valen sobre la aplicación y sobre un parámetro `IEndpointRouteBuilder` o `RouteGroupBuilder` de un método, llamado desde cualquier archivo.
- Un método que se pasa por su nombre es quien atiende, solo si es seguro.
- Un prefijo que llega a un método hallado solo por su nombre deja la ruta `inferred`.
- El prefijo pasa por los métodos que devuelven un sitio de rutas, también en cadena (`app.MapGroup("/c").MapUsers().MapOrders()`). Si no se sabe qué método es o qué devuelve, la ruta es `inferred`. Los que se llaman en círculo quedan sin su prefijo e `inferred`.
- Una lambda con un parámetro `RouteGroupBuilder` no publica sus rutas.

**Arranque y ramas**
- La tubería de un `IApplicationBuilder` es la aplicación si viene de un `WebApplication`, de la lambda de un `.Configure(…)` o del método de instancia `Configure` de una clase de arranque que no reciba además un sitio de rutas. Sobre ella solo `UseEndpoints` da un sitio de rutas. La de un método corriente cuelga de donde se le llame.
- Es clase de arranque la que se llama `Startup`, la que escribe `IStartup` o `StartupBase` (si el proyecto no tiene un tipo propio con ese nombre) y la de `UseStartup<T>()` o `UseStartup(typeof(T))`. Cuentan también sus bases. Las derivadas cuentan si la base escribe `IStartup` o `StartupBase` sin espacio de nombres; escrito entero, cuenta esa clase y no las que heredan de ella.
- Si el proyecto llama a ese `Configure`, o lo pasa a `Map` o `MapWhen`, manda eso; pasado a otro método, sigue contando como el del arranque. El de otra clase queda sin montar: sus rutas salen probables y sin prefijo.
- `Map` y `MapWhen` sobre una tubería, un sitio de rutas o el parámetro de otra rama abren una rama que no se entiende. Si es una lambda y su `UseEndpoints` declara rutas, no salen y hay aviso (`unread-routes`); con solo controladores no avisa. Lo mismo con `UseWhen`.
- Un `Map` sobre algo que no se reconoce como la tubería (tras un `Use`, un campo, `app.New()`), si recibe el `Configure` de una clase de arranque, deja sus rutas probables. El `Map` de un conversor no lo hace.
- Un `Map` sobre el parámetro de `UseWhen` abre también una rama. El `UseEndpoints` de ese parámetro tampoco da rutas, salvo que escriba `IApplicationBuilder`: entonces salen probables y sin prefijo.

Una constante del proyecto en una ruta se sustituye por su valor. Si no se conoce, la ruta es `inferred`.

#### Archivos generados
No se analizan `*.g.cs`, `*.designer.cs` ni `*.generated.cs` (`GENERATED_NAMES`, sin distinguir mayúsculas), ni lo de `obj/` (`OUTPUT_FOLDERS`). Las listas están en `input/rules.ts`.

Para que un `using` de lo que declaran no salga como paquete, `projects.ts` saca sus nombres de la ruta: la raíz del proyecto (`RootNamespace` o el nombre del `.csproj`) más las carpetas. Límite: un archivo generado que no sigue las carpetas puede salir aún como paquete.

#### Límites
Con 1 MB, un atributo con medio millón de argumentos o `$"{` repetido tumban la gramática. Hay archivos hechos a propósito que la tumban ya con 128 KB. Ese archivo falla y el resto se analiza (comprobado en el motor y, con un E2E, en la web). Con seis a la vez se llega al tope de reinicios y el análisis no termina (ver «Reinicios»). Los 2 s por archivo cubren la gramática, no la extracción. Más límites, al final de la especificación de la 3.4.

### Archivos de `adapters/typescript`
| Archivo | Qué hace |
|---|---|
| `adapters.ts` | Define los dos adaptadores y sus reglas. |
| `extract.ts` | `extractFile`: une el resto, elige el comentario del módulo y aplica el tope de tamaño. |
| `context.ts` | Lo que se va juntando de un archivo y a quién pertenece cada comentario. |
| `declarations.ts` | Declaraciones de primer nivel y de `namespace`, variables y patrones. |
| `members.ts` | Miembros de clase, interfaz, tipo objeto y enum. |
| `callable.ts` | Parámetros, tipos y modificadores, como texto del código. |
| `exports.ts` | Formas de exportar, CommonJS y a qué símbolo apunta cada una. |
| `errors.ts` | Código roto: cabeceras no fiables, cuenta de errores y `export` atrapados. |
| `comments.ts` | Saca los comentarios del árbol y busca el `/** */` que precede. |
| `jsdoc.ts` | Lee el texto de un `/** */`. |
| `hash-text.ts` | Calcula `hashText`. |
| `source.ts` | Posiciones, nombres y firmas en una línea. |
| `usage.ts` | Una pasada con cursor y sin recursión: imports, llamadas, herencia, ámbitos, complejidad y errores. |
| `imports.ts` | Qué trae cada `import`, `export … from` y `require`, y con qué nombres. |
| `callee.ts` | El nombre y el receptor de una llamada, un `new` o un `extends`. |
| `scopes.ts` | `ScopeLog`: apunta ámbitos y usos, y al final dice qué nombres son locales. |
| `references.ts` | Da la forma final a imports y referencias: quita lo local y lo repetido y pone el origen. |
| `builtins.ts` | La lista fija de métodos de los tipos integrados. |
| `resolution/` | `resolveImport`: a qué archivo o paquete apunta un import. |
| `endpoints/` | Rutas HTTP, enrutadores y montajes (ver «Endpoints»). |

Dentro de `resolution/`:

| Archivo | Qué hace |
|---|---|
| `resolve-import.ts` | Entrada. Ruta relativa, alias, paquete propio, `#` o paquete de fuera. |
| `project-files.ts` | A qué archivo lleva una ruta: extensiones, `index` y código fuente. |
| `project-config.ts` | Lee la configuración una vez por índice y lleva su tope de trabajo. |
| `config-json.ts` | Lee `package.json` y `tsconfig.json` como datos hostiles. |
| `aliases.ts` | `paths`, `baseUrl` y `extends`. |
| `packages.ts` | Paquetes del proyecto: `exports`, `main` y carpetas de salida. |
| `patterns.ts` | Patrones con un `*`. Gana el más concreto. |
| `package-name.ts` | De qué paquete es un import y cuáles son módulos de Node. |

### De un árbol a `FileExtraction` (TypeScript y JavaScript)
1. `collectComments` recoge los comentarios del árbol y se elige el del módulo. En un JSDoc, `@summary`, `@description`, `@desc` y `@classdesc` son resumen y descripción (`jsdoc.ts`). El orden es: lo de `@summary`, el texto suelto y lo demás como está escrito. El primer párrafo es el resumen. La sangría de un `@example` no depende del primer texto. Una comilla dentro de una expresión regular no abre un texto en la firma.
2. Las sentencias de primer nivel se miran en orden, desde una pila. No hay recorridos recursivos sobre sentencias anidadas en `namespace`, `declare` o errores. Si la señal se cancela, se para.
3. Cada declaración crea borradores de símbolo, y cada `export` queda anotado.
4. Los borradores se ordenan por posición.
5. `readUsage` recorre el árbol entero una vez. Apunta imports, usos y ámbitos, y suma a cada función su complejidad y lo que lanza.
6. `createSymbolIds` da identificador a los borradores.
7. `resolveExports` enlaza cada exportación con su símbolo y marca lo exportado.
8. `readRoutes` saca endpoints, montajes, enrutadores y constantes de ruta.
9. Se completan visibilidad, `exported` y `hashText`.
10. Se meten los símbolos y las exportaciones que caben en el tope de salida. Lo del paso 8 ya cuenta para el tamaño.
11. En el sitio que queda entran los imports y después las referencias (`rawImports` y `rawReferences`).

El módulo se llama como el archivo sin la última extensión y su `namespace` es `null`. Las exportaciones de dentro de un `namespace` o `declare module` no salen en `module.exports`.

### `bodyHash`
No lo pone el adaptador: entrega `hashText`.

### Topes
| Constante | Valor | Al pasarse |
|---|---|---|
| `MAX_SYMBOLS` (`shared/names.ts`) | 10.000 símbolos por archivo | `limit-reached`, `params.limit: "symbols"` |
| `MAX_DEPTH` (`shared/names.ts`) | 32 niveles | `limit-reached`, `params.limit: "depth"` |
| `MAX_RESULT_BYTES` (`shared/result.ts`) | 50 MB (52.428.800 bytes UTF-8 del JSON) | Se omite lo que no cabe, `limit: "symbols"` |
| `MAX_QUALIFIED_NAME` (`shared/names.ts`) | 500 caracteres | Se recorta y acaba en `…` y un resumen del nombre entero |
| `MAX_SIGNATURE` (`shared/source.ts`) | 1.000 caracteres | Se recorta con `…` |
| `MAX_CHAIN` (`exports.ts`) | 32 asignaciones en `a = b = …` de CommonJS | La asignación no exporta nada, sin aviso |
| `MAX_REFERENCES` (`extract.ts`) | 10.000 imports y referencias por archivo, entre todos | `limit-reached`, `params.limit: "references"` |
| `MAX_THROWS` (`shared/names.ts`) | 100 por función | El resto no sale, sin aviso |

En el tope de salida, las exportaciones tienen reservada hasta la mitad del sitio. Los símbolos van antes que los imports y las referencias. Si estos no caben, el aviso es `references`.

`resolveImport` tiene sus topes:

| Constante | Valor |
|---|---|
| `MAX_STEPS` (`project-config.ts`) | 100.000.000 pasos en alias y paquetes por proyecto. Al agotarse responde `exhausted` |
| `MAX_PATH` (`project-files.ts`) | 1.024 caracteres |
| `MAX_EXTENDS` (`aliases.ts`) | 32 archivos siguiendo `extends` |
| `MAX_TARGETS` y `MAX_NODES` (`packages.ts`) | 100 destinos y 1.000 nodos por entrada de `exports` |
| `MAX_OUTPUTS` (`packages.ts`) | 4 carpetas de salida probadas en una ruta |

### `hashText`
Es el texto que se resumirá para caducar las explicaciones.
- Parte del código del símbolo, sin los `/** */`.
- De cada símbolo que contiene no lleva el texto, sino su resumen (dos FNV-1a, 16 caracteres hexadecimales). Así el total no crece al cuadrado.
- En una variable, delante va lo que precede al primer nombre (`export const`).
- Si varios nombres salen del mismo patrón, cada uno lleva ese prefijo, su nombre y el resumen del trozo.

**Cambiar este cálculo caducaría las explicaciones guardadas.**

### Código roto
- No lanza por errores de sintaxis. Sale un diagnóstico `syntax-error` por archivo, con el número de errores y la posición del primero.
- Un símbolo con la cabecera rota no sale. Se da por rota también la de lo que va pegado en la misma línea a un trozo que no se entiende.
- Lo que va detrás de un `{`, `(` o `[` sin cerrar puede ser local de una función: de ahí solo valen los `export` y los `import`.
- Los `export` atrapados dentro de una sentencia con errores se tratan como de primer nivel.

## Enlazador
Está en `packages/engine/src/linking`. Une lo que cada archivo ha dado por separado. No conoce ningún lenguaje: a qué apunta un import se lo pregunta al adaptador. Los requisitos son R17 a R29 de `docs/specs/fase-1/1.4-enlazador-y-relaciones.md`.

| Archivo | Qué hace |
|---|---|
| `link.ts` | `linkProject`. Lleva el orden, junta relaciones y avisos. |
| `tables.ts` | Prepara lo extraído para buscar por nombre. Ordena por ruta y pregunta por los imports. |
| `names.ts` | A qué lleva un nombre: exportaciones, imports, `namespace`, miembros y herencia. |
| `references.ts` | A qué apunta cada llamada o herencia. |
| `parts.ts` | La visibilidad de los tipos escritos en varias partes. El adaptador dice qué partes no la escriben y vuelve a decidir qué se exporta. |
| `routes.ts` | Pone los prefijos a los endpoints y busca quién los atiende. |
| `scoped.ts` | A qué lleva un nombre en los lenguajes con `scoped`. |
| `scoped-routes.ts` | Sus rutas: controladores heredados, constantes y enrutadores entregados de un método a otro. |
| `steps.ts` | El tope de trabajo. |

### Orden de `link.ts`
1. Los imports de todos los módulos. Van primero por si luego se agota un tope.
2. La herencia de todos, porque las llamadas la necesitan. Con `scoped`, una clase que necesita la herencia de otra va después, sea cual sea su archivo.
3. Las reexportaciones (cada exportación con `from` recibe su `symbolId`) y los `imports` por tipos nombrados.
4. Las referencias: llamadas, `new` y las relaciones de herencia.
5. Los endpoints: prefijos y `handlerId` (`routes.ts`).
6. Los avisos.

### Campos opcionales del contrato
Están en `adapters/types.ts`. Los añadió la 3.2 para Python, y la 3.7 `requiredFramework`, sin nombrar ningún lenguaje en `linking/`. No cambian el modelo guardado.

| Campo | Para qué |
|---|---|
| `RawImport.names` con `local: "*"` | Abre todo lo que exporta el destino (`from x import *`). |
| `names[].submodule` | Si el destino no declara el nombre, el import es de ese submódulo. |
| `RawReference.receiver` `{ kind: "type" }` | El método se busca en el tipo escrito. |
| `RawReference.isDoubtful` | La relación no pasa de `inferred`. |
| `RawReference.bringsNoVerbs` | Una base de fuera que no trae verbos a una vista. |
| `FileExtraction.open` | Módulo abierto: lo no exportado se puede importar. Con él, las bases mandan de izquierda a derecha. |
| `open.passesStars` | `import *` se lleva también lo que el módulo se llevó con `*`. |
| `open.seesStatic` | Desde `self`, un tipo o la clase se ven los miembros `static` y los demás. |
| `open.mayConstruct` | Llamar a una clase es `instantiates`. |
| `FileExtraction.verbs` | Los verbos que contesta un símbolo cuando atiende como vista. |
| `endpoint.methodsFromHandler` | El método lo dice quien atiende: sale un endpoint por verbo. |
| `endpoint.handler.isClass` | Quien atiende puede ser una clase. |
| `endpoint.requiredFramework` | Interno (`ExtractedEndpoint`): el enlazador descarta la ruta si el objeto importado no resulta de ese marco. |
| `RawMount.replaces` | El prefijo sustituye al propio del hijo en vez de sumarse. |

### Nombres por espacio de nombres: `scoped`
`FileExtraction.scoped` (`ScopedModule`) es para los lenguajes en los que un nombre se ve por su espacio de nombres y no por el archivo que lo trae. Hoy lo usa C#. El enlazador no lo nombra.

| Campo | Para qué |
|---|---|
| `root` | El prefijo de un nombre escrito desde el global. |
| `declared` | Los espacios de nombres que declara, tengan o no tipos. |
| `spaces` | El de cada símbolo de primer nivel. |
| `opens` | Lo que abre: nombre, alias, `isStatic`, `isGlobal` y dentro de qué espacio está escrito. |
| `types` | Los tipos que se nombran: de ellos salen los `imports`. |
| `members` | El tipo escrito de cada campo y propiedad. |
| `captured` | Parámetros del constructor principal de un `partial`. |
| `extensions` | Los métodos de extensión. |
| `routes` | Constantes, controladores, acciones, rutas y montajes (`ScopedRoutes`). |

Los datos del marco web los aporta el adaptador en `routes.framework`: su nombre, el espacio de nombres sin el que sus atributos no cuentan, el sufijo de las clases de atributo y los marcadores de una plantilla.

`RawReference` gana además `arity`, `args`, `through` y `receiverArity`: genéricos, argumentos y miembros por los que se pasa.

### Resultado
`linkProject` recibe las extracciones, los adaptadores, todas las rutas del inventario y el texto de manifiestos y configuración. No modifica lo que recibe. Devuelve `modules`, `relations`, `endpoints` (ya con los prefijos) y `diagnostics`: los del enlazado y, una vez, el aviso de que faltan rutas, aunque sea por el tope de un archivo.

### `Confidence` en la práctica
| Valor | Cuándo sale |
|---|---|
| `exact` | Un solo destino hallado por un import, un nombre visible, un miembro o `this` y `super`. También heredar de algo importado de fuera. |
| `inferred` | Se busca por el nombre del método y hay uno solo. También heredar de un global, como `Error`. |
| `ambiguous` | Varios destinos: de 2 a 10 métodos con ese nombre, o un nombre que lleva a varios símbolos o módulos. |

Las relaciones con el mismo tipo, origen y destinos se juntan y queda la más segura.

Una llamada buscada por el nombre del método solo se une a métodos de su mismo lenguaje. TypeScript y JavaScript cuentan como uno, porque comparten `resolveImport` (`methodsFor`, en `tables.ts`).

Tampoco se une a un privado de otra clase: C#, `private` y `#nombre` de TypeScript y JavaScript. En Python el guion bajo es un convenio y se sigue ofreciendo. Límite: un privado llamado con `as any` ya no sale en «Puede que llame a».

### Topes del enlazador
| Constante | Valor | Al pasarse |
|---|---|---|
| `MAX_RELATIONS` (`link.ts`) | 300.000 relaciones | `limit-reached`, `params.limit: "relations"` |
| `MAX_UNRESOLVED` (`link.ts`) | 10.000 avisos `unresolved-import` | `params.limit: "unresolved-imports"` |
| `MAX_STEPS` (`steps.ts`) | 50.000.000 pasos | `params.limit: "link-steps"`. Sale lo que se tenga |
| `MAX_CANDIDATES` (`references.ts`) | 10 candidatos por nombre de método | La relación no sale. Un aviso `call-targets` con `count` |
| `MAX_TEXT` (`link.ts`) | 200 caracteres del texto de un import o de un nombre externo | Se recorta |
| `MAX_PARTS` (`references.ts`) | 64 tramos en un receptor | La referencia no sale, sin aviso |

El aviso `link-steps` sale también si `resolveImport` responde `exhausted`.

## Endpoints
Rutas HTTP de Express, Fastify, NestJS, Next, FastAPI, Flask, Django y ASP.NET. Las de ASP.NET se explican en «C#». Los requisitos y los límites conocidos están en `docs/specs/fase-1/1.5-endpoints-cobertura-y-secretos.md` y `docs/specs/fase-3/3.2-python-relaciones-y-endpoints.md`. Los de Python se leen en `adapters/python/endpoints.ts` (ver «Python»).

Primero, cada archivo. En TypeScript y JavaScript, en `adapters/typescript/endpoints`:

| Archivo | Qué hace |
|---|---|
| `collect.ts` | Apunta nombres, llamadas y clases decoradas durante la pasada de `usage.ts`. No decide nada. |
| `bindings.ts` | Qué es cada nombre y cuáles son enrutadores. |
| `paths.ts` | Lee el texto de una ruta. Juntar y normalizar, con `shared/route-path.ts`. |
| `next.ts` | Rutas de Next, por el sitio del archivo y lo que exporta. |
| `build.ts` | `readRoutes`: saca `endpoints`, `mounts`, `routers` y `constants`. |

Después, el proyecto entero, en `linking/routes.ts`. No conoce ningún marco: usa lo que dicen los enrutadores y montajes. Aplica los prefijos, también entre archivos, sin recursión (los montajes en círculo terminan). Rellena `handlerId` solo si es seguro y se puede llamar. Si no se conoce todo hasta la aplicación, el endpoint es `inferred`. Si el endpoint trae `requiredFramework` y su enrutador es de otro marco, se descarta.

- **A través de una función:** el adaptador dice qué devuelve (un enrutador suyo o el que recibe), y el prefijo del montaje llega a sus rutas. Si no se ve que lo devuelva y solo crea uno, ese es el último recurso.
- **Baja a `inferred`, con su prefijo:** cuando el valor no es seguro. Por ejemplo, una función que además puede devolver otra cosa, o un nombre que recibe dos valores.
- **`methods` de una vista de Flask:** la lista que escribe la clase solo cuenta en rutas de Flask. En ellas sustituye a los nombres de sus métodos y a lo de sus bases.
- **Todos los niveles:** el prefijo pasa por las funciones que devuelven lo que crea otra (`return base()`), por `export const api = made` y por un método estático que crea el enrutador. Sale segura si las dos ramas de un `if` crean lo mismo, y en Python si se crea dentro de un `with`.
- **`fastify-plugin`:** lo que envuelve se registra sin el `prefix` de su `register`, pero con el de quien lo registra. Con `encapsulate: true` el `prefix` vale. Con opciones que no se ven, probable.
- **NestJS:** las rutas heredadas salen con el prefijo de la hija, y si la hija redefine el método manda lo suyo. `@Sse` es un `GET`, salvo que sus opciones digan otro método; si no se leen, `ANY` probable. Un método `static` no atiende rutas. El prefijo global se sigue por varios `.then()`; si no se sabe qué recibe el siguiente, la ruta no sale como segura sin él.
- **Una `app` sin tipo que se pasa a una función** (`setup(app)`): sus rutas salen probables, con el prefijo de lo que se pasa.

Límites:
- En TypeScript, un enrutador reasignado por otra función en una rama sigue saliendo seguro si se usa en el mismo módulo.
- Las clases base que salen de una función (`extends Base(Dto)`) no se siguen.
- En `register(app)` solo se sigue el primer parámetro.
- Un archivo que nombra un marco web, con más de 20.000 asignaciones y ninguna ruta, aún avisa de demasiadas rutas.

El método de un endpoint es un verbo HTTP, `ANY` o `WEBSOCKET` (FastAPI).

Topes principales: 1.000 endpoints y 1.000 montajes por archivo, 50.000 combinaciones por archivo, 20.000 endpoints por proyecto, 100 prefijos por enrutador, nombres de 500 caracteres y rutas de 1.000 con prefijos. Al faltar rutas sale `limit-reached`, `params.limit: "endpoints"`.

## Cobertura
`measureCoverage` (`analysis/coverage.ts`) recibe `files`, `modules`, `symbols`, `relations` y `endpoints` de un modelo y devuelve un `CoverageReport`. Lo llama `analyzeProject`.
- Cuentan los símbolos exportados y los que atienden un endpoint. No cuentan los de archivos de prueba, miembros de enum, propiedades, campos, constructores, `namespace` ni lo marcado `@internal`, `@hidden`, `@ignore` o `@private` (ni lo que cuelga de ello).
- Las sobrecargas son una sola cosa. Está documentado lo que tiene resumen, descripción o `@inheritDoc`.
- `importance`: 3 si se exporta, 3 si atiende un endpoint, 0,5 por llamada (hasta 10) y 0,1 por punto de complejidad (hasta 20).
- `missing` va de más a menos importancia, con sus motivos. `byModule` cuenta por módulo.

## Secretos
`src/security` cambia claves por `***` y conserva el resto. Lo aplica `analyzeProject` (ver «Claves»). Los requisitos están en `docs/specs/fase-1/1.5-endpoints-cobertura-y-secretos.md`, `docs/specs/fase-3/3.6-tapado-de-claves.md`, `docs/specs/fase-3/3.8-claves-que-siguen-a-la-vista.md` y `docs/specs/fase-3/3.10-lo-que-dejo-la-3.9.md` (R1 a R9).

| Archivo | Qué hace |
|---|---|
| `redact.ts` | `redactSecrets(text)`: devuelve `text` y `count`. Junta lo hallado y lleva el orden de las pasadas (ver «Orden»). `redactCode`, para lo que se sabe que es código. `hideSecrets` y `maskHidden`, para el código que se analiza. |
| `formats.ts` | Claves reconocibles por su forma, y contraseñas en URL y cadenas de conexión. Entre ellas, las direcciones de webhook de Slack y de Discord. |
| `split.ts` | Claves de formato conocido partidas en trozos sumados o pegados, se llamen como se llamen. |
| `pem.ts` | Claves privadas PEM. En un archivo entero, una sin cerrar se tapa hasta la primera línea que no lo parece. |
| `assignments.ts` | Busca los nombres de clave y los valores sin comillas. Lo demás que vale un nombre lo lee `values.ts`. |
| `values.ts` | Lee el valor que sigue a un nombre: listas, objetos, condicionales, funciones, trozos sumados o unidos y llamadas. |
| `literals.ts` | Un texto entre comillas: dónde empieza, dónde acaba y qué parte es fija. |
| `zones.ts` | Si un punto está dentro de una cadena o de un comentario. |
| `context.ts` | Si una cadena es la ruta de un endpoint o un nombre (de módulo, índice, método…). |
| `judge.ts` | Qué es una clave y qué no. |
| `names.ts` | Cómo se llama una clave, con o sin número al final, y la lista cerrada de palabras de campo. |
| `positional.ts` | Contraseñas sin nombre en una lista cerrada de sitios: `auth=(…)`, `HTTPBasicAuth`, `HTTPDigestAuth`, `NetworkCredential` (también `NetworkCredential c = new(…)`) y `auth: […]`. |
| `comparisons.ts` | Lo que se compara con un nombre de clave. |
| `arguments.ts` | La clave como argumento de una llamada. |
| `options.ts` | La clave como opción de una orden. |
| `config.ts` | YAML en varias líneas, XML, cadenas de conexión separadas por espacios y líneas `ENV`, `ARG` y `export`. |
| `settings.ts` | Si una línea `nombre: valor` de un texto suelto es de configuración. |
| `random.ts` | Textos de 32 caracteres o más con pinta de clave, aunque su nombre no diga nada. En el código, solo entre comillas. |
| `commands.ts` | Claves en órdenes y peticiones: `-e` y `--env`, cabeceras, parámetros de una URL, `Authorization: Basic` y `curl -u`. En un archivo entero, solo en cadenas y comentarios. |
| `floor.ts` | El suelo: las reglas de asignación de antes de la 3.6. |
| `finding.ts` | Lo común: la marca `***`, las marcas de `hideSecrets`, los grupos de una clave partida y los valores de relleno. |
| `symbols.ts` | `redactSymbol` y `redactDoc`. No modifican lo que reciben. En un símbolo, el comentario va por `redactComment` y el resto (firma, decoradores, tipos, valores por defecto…) por `redactCode`. |
| `aliases.ts` | Copia del texto en la que los nombres nuevos (R3) se escriben como los de siempre, y el `\|` de `i<n\|0>{}` como otro signo (R7). Lo hallado se lleva al original. |
| `labels.ts` | La clave tras una etiqueta, en un comentario o un texto suelto (R1 y R2). |
| `orders.ts` | Las órdenes y la configuración de la R4. |
| `permissions.ts` | Lo único que la 3.10 deja de tapar (R6 y R8). |

Dos ideas mandan:
- **Ante la duda, se tapa.** `values.ts` consume los signos que no entiende y sigue leyendo.
- **El suelo (`floor.ts`).** Las reglas de asignación anteriores a la 3.6 se aplican siempre, y el lector nuevo solo puede añadir. Parecen repetidas con `assignments.ts`, pero no se quitan: el lector nuevo puede perderse donde ellas leen bien, y volvería a verse una clave que antes se tapaba. `floor.ts` usa `isSecret` de `judge.ts`, así que un cambio ahí también le afecta. `test/secrets-floor.test.ts` lo compara con una copia congelada de las reglas anteriores (`test/frozen/`).

`assignments.ts` y `floor.ts` entienden también las formas de Python:
- Tipos anotados, como `Optional[str]`, `str | None` o `"Secret"`.
- Cadenas con prefijo (`b"…"`, `rf"…"`) y de tres comillas.
- Valores envueltos, como `SecretStr(…)`, `Field(..., default=…)` o `Column(String(50), default=…)`.
- Valores de respaldo, como `os.getenv("X", "…")` o `x or "…"`.

Con `extended`, además, las formas de C#. El motor lo activa solo en los archivos de un adaptador con `extendedSecrets`:
- Cadenas `@"…"` y `$"…"`, y claves con `\"` dentro de otra cadena.
- Claves de configuración con `:`, `GetEnvironmentVariable`, `GetValue<…>` y `Configuration["…"]`.
- Atributos que hablan de identificarse, como `[ApiKey("…")]` o `[Auth(Key = "…")]`.
- Cadenas de conexión con espacios alrededor del `=`. Una llamada, como `pwd=Leer()`, no se toma por contraseña.
- La etiqueta XML que cierra no se tapa con la clave.

`security/comments.ts` (`commentKeys`, llamado desde `redact.ts`) lee además una segunda vez el texto de los comentarios, sin sangría, marcas de lista, casilla, cita o título, barras de escape ni énfasis pegado a un nombre de clave, y tapa un valor con forma de clave que vaya solo en la línea siguiente a `password:`, o que siga al nombre en su línea con más texto detrás (`password: *** (solo en desarrollo)`). Solo añade hallazgos, y no se usa con el código.

`redactSecrets` y `hideSecrets` llevan `extended` activado si no se dice otra cosa. El aviso de clave del editor de README de la web lo usa así.

### Formas de la 3.8
- **Contraseñas y secretos de solo letras.** Tras `password`, `passwd`, `pwd`, `passphrase`, `secret` o `secret_key` se tapa también un valor como `"dev-secret"`. Tras un nombre de token o de clave de API, no.
- **Palabras de campo.** `names.ts` tiene una lista cerrada (`FIELD_WORDS`). Un texto hecho solo de ellas, como `"confirm_password"`, nombra un campo y se queda.
- **Nombres con número** (`password2`, `API_KEY_1`), en `names.ts` y `assignments.ts`.
- **Comparaciones** (`comparisons.ts`): `==`, `===`, `!=`, `!==`, `is` y `.Equals(…)`, a los dos lados. No cuentan `typeof` ni las opciones de una orden.
- **Argumentos** (`arguments.ts`): con el nombre justo antes, como en `headers.set("x-api-key", "…")`, o con la clave en el nombre de la función, como en `setPassword("…")`. En este segundo caso el valor necesita 8 caracteres o más, con letras y cifras. En el primero, sin esa pinta no cuentan, entre otros, las traducciones, los errores de un campo ni las reglas de validación.
- **Órdenes** (`options.ts`): `--password`, en cualquier orden, también en listas de argumentos. `-p`, solo en `mysql`, `mysqldump`, `mariadb`, `docker login` y `sshpass`. En un archivo de código, la orden escrita en una línea solo se mira en cadenas y comentarios.
- **Configuración** (`config.ts`): listas y bloques YAML (`passwords:`, `password: |`), `<password>…</password>`, `<add key="…" value="…"/>` y cadenas `host=… password=…`.

### Formas de la 3.10
- **Etiquetas** (`labels.ts`): `Database password: K` o `user: a, password: K`. A media línea se pide un valor de 8 caracteres o más, con letras y cifras. Solo hasta el final de la línea valen las reglas de `password: valor`.
- R1 y R2 solo actúan en `redactSecrets` y `redactComment`.
- **Nombres nuevos** (`aliases.ts`): entre otros, `DB_PASS`, `SECRET_KEY_BASE`, `SigningKey`, `contraseña` y `API key`.
- **`pass` a secas** solo cuenta si lo que sigue tiene 6 caracteres o más con letras y cifras, o si cerca hay `user`, `username` o `auth` con `:` o `=`. `pass(` es una función.
- **Órdenes y configuración** (`orders.ts`): `--token x`, `--db-password x`, `helm --set`, `terraform -var`, `vercel env add`, `setx`, `redis-cli -a`, `aws configure set`, `gh secret set`, `ENV NOMBRE clave` y `name:` con `value:`, entre otras.
- **`my`:** tras un nombre de contraseña o de secreto, `MyPassword123` se tapa. `my-secret` se queda.
- **Permisos** (`permissions.ts`): `read`, `write`, `none`, `get` y `list` se quedan solo tras `id-token:` o `secrets:`, como valor entero o en una lista de permisos. También se quedan un tipo entre acentos graves en un texto suelto y las listas `['word', valor]` de un analizador de texto.

### Las puertas
- `redactSecrets`: texto suelto. Es la única que exporta `index.ts`.
- `redactComment`, `redactCode` y `hideSecrets` son pasos internos.
- `analyzeProject` usa `redactSecrets` en los textos sueltos. En los símbolos, `redactComment` para el comentario y `redactCode` para el resto.
- La exportación lee el modelo ya tapado; no vuelve a tapar.
- La IA no existe aún. Lo planeado (`PLAN.md`) es que use `redactSecrets`.

### Orden
- Al final va la pasada de la 3.10 (`laterKeys`, en `redact.ts`). Lee lo que las demás ya han tapado, así que solo añade. Con nombres nuevos repite las reglas de siempre sobre los tramos que los rodean. Si tapa algo, se vuelve a empezar, salvo con textos de más de 100.000 caracteres.
- Primero van las pasadas de la 3.6, que leen el mismo texto que leían. Como mucho, 4.
- Las formas de la 3.8 se leen del texto de partida y se tapan al final. Solo añaden: no pueden hacer que vuelva a verse algo.
- Si algo ha cambiado se empieza de nuevo, como mucho 3 veces. Con textos de más de 100.000 caracteres, no.

### Valores sin comillas
- `redactSecrets` trata el texto como suelto: una línea puede ser de configuración.
- `redactCode` es interno (no lo exporta `index.ts`). Se usa en firmas, tipos y valores por defecto. En él, un valor sin comillas es un nombre o un tipo: no se aplica la lectura de ajustes. Lo mismo en `hideSecrets`. Las reglas de la 3.6 siguen valiendo.
- En un texto suelto, `NOMBRE=valor` cuenta como ajuste sin sangría, tras un guion, o con `export`, `ENV` o `ARG`.
- Una línea `nombre: valor` cuenta como ajuste (`settings.ts`) salvo si hay una señal de código: la línea acaba en `{`, `(`, `,` o `;`; la anterior acaba en coma; queda una llave o un paréntesis abierto de antes; o cuelga de un `class` o un `def`. Bajo `Args:`, `Parameters:` y parecidos, un valor en PascalCase se toma por un tipo.

### Juez congelado
- `test/frozen/3.6` es una copia de las reglas de la 3.6. `test/secrets-floor-36.test.ts` comprueba, por combinaciones, que nada de lo que tapaba se ve.
- `test/frozen/3.9` copia las de la 3.9. `test/secrets-floor-39.test.ts` comprueba lo mismo. Lo que la 3.10 deja de tapar (R6 y R8) no está entre sus claves.

### Límites
Quedan a la vista, entre otros:
- **Sin comillas en texto suelto**, sobre todo valores sin forma de clave (menos de 8 caracteres, o sin letras y cifras): si la línea acaba en `{`, `(`, `,` o `;`, o la anterior en coma; si hay una llave o un paréntesis sin cerrar antes; bajo `class` o `def`; en PascalCase bajo `Args:`, `Parameters:` y parecidos; `NOMBRE=valor` con sangría y sin `export`, `ENV` ni `ARG`; el valor en la línea siguiente de `password:`, fuera de un comentario de código; `{password: X}` en una línea; mapas bajo `passwords:`; contraseñas con espacios en YAML o XML.
- **Etiquetas:** `Admin token: AdminToken2024` (tras `token`, se confunde con un tipo); `password: Verano24Segura;` sola en su línea y sin marca de comentario; `# password = veranoAzul24` y `Database password = supersecret12` (tras `=` y con dos cifras o menos, se confunde con una variable); `Default password for the public demo: …` y `# Test case password: …`.
- **Con comillas:** `password = hash("supersecret")` (solo letras dentro de una llamada); tuplas `("SECRET_KEY", "…")`; dos nombres en mayúsculas seguidos; `(password) == "…"`, `compare(password, "…")` y comparaciones partidas en más de una línea.
- **Órdenes y configuración:** `vercel env add --value K NOMBRE`; `vercel --prod env add` tras una tubería; en Kubernetes, `value:` antes de `name:`; `requirepass` dentro de un `redis.conf`; `podman login`, `mysqladmin`, `mariadb-dump` y `docker -H h login`.
- **Listas** de más de 20.000 caracteres bajo un nombre nuevo.
- **La fila 219 de la 3.9:** ``token ? `?token=${token}` : ''`` en un comentario sale con `***` sin ser una clave.
- **XML:** `<property name="password">x</property>`, `<setting><value>`, `<entry key>` y `<string name="password">` de Android.
- `password_v2`; claves en prosa y en tablas de Markdown; textos al azar de menos de 32 caracteres sin nombre de clave; direcciones con el token en la ruta, salvo Slack y Discord.
- En C#, `new("u", "…")` sin el tipo delante.
- Una lista cuyo primer valor empieza por un signo de cierre, tras una comilla suelta.

Se tapan sin serlo:
- `password: text` o `varchar` en un texto suelto.
- `secret: HmacSecret` fuera de `Args:`.
- El nombre del almacén dentro de `"Secrets": {}`.
- `<Password>Contraseña</Password>`.
- `'secrets': 'secrets#…'`, y la cadena de la línea siguiente si la anterior acaba en un operador.

Tiempo: con 1 MB que mezcla las dos peores formas tarda cerca de 1 s. La prueba de esas parejas (`test/secrets-time.test.ts`) tiene un tope de 1,6 veces el normal.

La R9 de la 3.10 pide menos de 1 s con 1 MB. Las peores formas conocidas tardan de 0,7 a 0,95 s en el portátil: nombres nuevos y antiguos alternados, `- DB_PASS: a` repetido y `pass_word` repetido, la más justa. El tiempo crece en proporción al tamaño. `test/secrets-time-310.test.ts` mide las formas de la 3.10, menos esa última.

## Hechos del proyecto
`extractFacts` (`analysis/facts/facts.ts`) recibe los archivos del modelo, el texto de lo leído y una función que tapa claves. Devuelve `ProjectFacts` y sus diagnósticos. Lo llama `analyzeProject`. Los requisitos y los límites conocidos están en `docs/specs/fase-2/2.1-hechos-del-proyecto.md`. La web no tiene una pantalla de hechos: enseña los dos avisos, los usa en el README generado y busca con `existingReadme` el README que ya había.

### Qué archivos cuentan
- No cuentan los ignorados, los excluidos a mano, las rutas inseguras ni las dependencias.
- Tampoco lo que está en una carpeta que empieza por punto o es de ejemplos, plantillas o datos de prueba (R5).
- Un archivo de código no es un manifiesto.
- Un archivo generado no cuenta, salvo un archivo de bloqueo que no esté en `dist`, `coverage` u `obj`.
- Un archivo de prueba solo cuenta si es un manifiesto que puede declarar `tests`, y solo para eso.

### Un lector por manifiesto
Un lector (`ManifestReader`, en `reader.ts`) dice qué nombres reconoce y qué datos da. O lee el archivo (`read`, que da `null` si está roto) o le basta con que exista (`exists`). Devuelve lo que afirma el archivo, con su trozo. Para añadir un tipo de manifiesto se escribe un lector y se pone en `READERS` (`manifests.ts`).

| Lector | Archivos | Datos |
|---|---|---|
| `package-json.ts` | `package.json` | nombre, descripción, licencia, stack, requisitos, gestor, instalación, scripts y pruebas |
| `pyproject.ts` | `pyproject.toml` | nombre, descripción, licencia, stack, requisitos y pruebas |
| `requirements.ts` | `requirements*.txt` | stack, instalación (solo `requirements.txt`) y pruebas |
| `csproj.ts` | `*.csproj` | nombre, descripción, licencia, stack, requisitos, instalación y pruebas |
| `csproj.ts` | `Directory.Packages.props` | las versiones de las referencias que no la escriben |
| `compose.ts` | `compose.yaml`, `compose.*.yaml` y `docker-compose*.yaml` (o `.yml`) | servicios y variables |
| `env-example.ts` | `.env.example`, `.env.sample` y `.env.template` | nombres de variables |
| `license.ts` | `LICENSE*`, solo en la raíz | licencia |
| `presence.ts` | archivos de bloqueo | gestor e instalación |
| `presence.ts` | Dockerfiles | Docker |
| `presence.ts` | `README.md`, solo en la raíz | README existente |

| Otros archivos de `analysis/facts` | Qué hacen |
|---|---|
| `facts.ts` | Elige lo que cuenta, llama a los lectores y monta cada dato. |
| `manifests.ts` | La lista de lectores, los topes y los avisos. |
| `merge.ts` | Junta valores iguales y marca los conflictos. |
| `structure.ts` | Las carpetas y cuántos archivos tienen. |
| `known.ts` | Listas cerradas de dependencias y gestores. |
| `launchers.ts` | Qué script lanza las pruebas. |
| `spdx.ts` | Los identificadores de licencia admitidos. |
| `requirement.ts` | Una dependencia de Python escrita en una línea. |
| `xml.ts` | Lector de XML acotado para los `.csproj`. |
| `env-blocks.ts` | Qué valor de un `.env` sigue abierto en la línea siguiente. |
| `json-positions.ts`, `toml-positions.ts`, `text.ts` | Dónde está escrito cada dato. |
| `script-values.ts`, `url-users.ts` | Tapan valores en scripts y usuarios en direcciones. |
| `interpolation.ts` | Los `$NOMBRE` y `${NOMBRE}` de un valor de Compose. |

`stack` solo lleva las dependencias de las listas de `known.ts`. Los lenguajes salen además de los archivos analizados.

**Compose**
- `extends` se sigue dentro del mismo archivo, para saber si un servicio se arranca solo. Hacia otro archivo no se sigue ni se avisa.
- `include` no se sigue. Sale `limit-reached`, `params.limit: "compose-include"`, y la sección Docker del README lo dice.
- Un servicio quitado con `!reset` no sale.
- `$VAR` sin llaves solo se lee en mayúsculas, suelto y sin dudas, para no enseñar un trozo de una clave. No salen como variables `v$VERSION`, `app_$ENV`, ni `$HOME/data` o `redis://$HOST:$PORT` dentro de una orden. Con un nombre que no es de clave, `ab-$CDEF` sí se lee.

**.NET**
- La versión de `Directory.Packages.props` (el más cercano hacia arriba) solo vale si el proyecto activa `ManagePackageVersionsCentrally`, en el `.csproj`, en ese archivo o en `Directory.Build.props`. Manda lo escrito en el `.csproj`. Con una condición o un valor calculado no se sabe.
- No se siguen los `<Import>` de los `.props`.

**PDM**
- Cuentan las pruebas de `tool.pdm`: sus grupos de desarrollo y sus scripts. En el README se lanzan con `pdm run`.

### `Fact` y `FactList`
- `name`, `description`, `license` y `existingReadme` son `Fact`: `found`, `conflict` (con sus opciones) o `missing`.
- El resto son `FactList`: cada elemento lleva `value`, `sources` y `conflict`.
- `missing` dice en qué archivos se miró o, si no hay ninguno, qué nombres se buscaban.
- Los datos sueltos salen de los manifiestos de la raíz. Si allí no hay y en todo el proyecto hay uno solo, vale ese. `LICENSE*` y `README.md` son solo los de la raíz.
- En una lista hay conflicto entre archivos distintos de la misma carpeta que dicen cosas distintas de lo mismo. Pasa en `stack`, `requirements`, `packageManager`, `install` y `scripts`. Entre gestores, solo dentro del mismo ecosistema (Node o Python).
- Cada origen es un archivo y un trozo. El trozo vacío del principio significa que la línea no se sabe o que basta con que el archivo exista.
- `install` se ejecuta en la carpeta de su origen.

### Qué se tapa
- Todo texto de un manifiesto pasa por la función que tapa claves de `analyzeProject` y por `hideUrlUsers`. Lo tapado cuenta para `secret-redacted`.
- Un nombre de variable o de servicio con algo que tapar se descarta.
- En los scripts, `hideScriptValues` cambia además por `***` los valores de variables y las credenciales pasadas como opción.
- De `.env.example` y Compose solo salen nombres.

### Topes y avisos
| Tope | Valor | Al pasarse |
|---|---|---|
| Archivos que se leen (`manifests.ts`) | 200, de menos a más hondos | `limit-reached`, `params.limit: "manifests"` |
| Tamaño de cada uno | 256 KB | El mismo aviso |
| Elementos de cada dato, entre todos | 10.000 | El mismo aviso |
| Valor, escrito como JSON | 8.000 caracteres | El mismo aviso |
| Compose (`compose.ts`) | 80.000 piezas, 64 niveles y 200.000 nodos con los alias expandidos | `manifest-invalid` |
| `pyproject.toml` y `.csproj` | 100 niveles | `manifest-invalid` |

Un manifiesto roto da `manifest-invalid` con su ruta, y los demás siguen contando.

## Entrada e inventario
Está en `packages/engine/src/input`. Los requisitos, los motivos para saltar un archivo y las listas de carpetas están en `docs/specs/fase-1/1.2-entrada-e-inventario.md`.

| Archivo | Qué hace |
|---|---|
| `open.ts` | `openInput`, `select` y `read`. Une el resto y lleva los totales. |
| `zip-directory.ts` | Lee el índice del zip (final y directorio central) con código propio. No descomprime. |
| `entries.ts` | Pone zip y carpeta en la misma forma, con la lectura de cada entrada sin ejecutar. |
| `layout.ts` | Comprueba las rutas, quita la carpeta raíz de un zip, aparta carpetas y resuelve repetidas. |
| `classify.ts` | Papel, lenguaje, si es de prueba y decisión, por ruta y tamaño. |
| `rules.ts` | Listas de nombres, extensiones y carpetas, y `omittedFolderReason`. |
| `gitignore.ts` | Recorre los `.gitignore` anidados y aplica los topes. |
| `gitignore-pattern.ts` | Compara un patrón como el `wildmatch` de Git, sobre bytes. |
| `zip-content.ts` | Saca una entrada: localiza sus datos, corta en los topes y comprueba tamaño y CRC-32. |
| `inflate.ts` | Deflate con `DecompressionStream("deflate-raw")`. |
| `encoding.ts` | Nombres del zip (UTF-8 o CP437) y texto de los archivos (UTF-8, o UTF-16 con BOM). |
| `limits.ts` | Los topes. |

### Abrir y leer
1. `openInput(input, languages)` carga en memoria los bytes del zip y lee solo su índice. De una carpeta no lee nada todavía.
2. Descomprime o lee únicamente los `.gitignore`, y ninguno si el origen es GitHub.
3. Devuelve `inventory` (una copia), `select` y `read`, o un código de error.
4. `select(overrides)` parte siempre del inventario inicial, no de la selección anterior.
5. `read(path)` descomprime o lee bajo demanda, y solo lo incluido en la última selección.

Las lecturas hacen cola y van de una en una. Así cada tope se aplica antes de empezar y no se juntan en memoria varias entradas a medias. Cada ruta cuenta una vez en los totales.

Los lenguajes llegan como dato (`SourceLanguage`): `input/` no conoce ninguno.

### Archivos de prueba
La regla vale para todos los lenguajes (`classify.ts`, listas en `rules.ts`). Es de prueba lo que cumple una de estas:
- Está en una carpeta `test`, `tests`, `__tests__`, `spec` o `e2e`, sin distinguir mayúsculas.
- Está en una carpeta acabada en `.test`, `.tests` o `.<algo>Test(s)` con la `T` mayúscula, como `Tienda.ContractTests/`. `Acme.Contest/` no cuenta.
- Su nombre es de prueba (`*.test.*`, `*.spec.*`, `test_*`, `*_test.*`, `*Test.*`, `*Tests.*` o `conftest.py`) y no es un esquema.

Las rutas de un archivo de prueba no se publican.

### Topes
En `limits.ts` (1 MB son 1.048.576 bytes):

| Constante | Valor |
|---|---|
| `MAX_ZIP_BYTES` | 50 MB |
| `MAX_ENTRIES` | 20.000 entradas del zip o archivos de la carpeta |
| `MAX_FILE_BYTES` | 1 MB por archivo |
| `MAX_TOTAL_BYTES` | 300 MB descomprimidos o leídos |
| `MAX_TOTAL_PACKED_BYTES` | 50 MB comprimidos leídos |
| `MAX_INCLUDED_FILES` | 5.000 |
| `MAX_PATH_LENGTH` | 1.024 caracteres |
| `MAX_REPORTED_PATH` | 200 caracteres de una ruta rechazada |
| `MAX_IGNORE_STEPS` | 50.000.000 pasos al comparar `.gitignore` |
| `MAX_IGNORE_RULES` | 50.000 reglas |
| `MAX_IGNORE_BYTES` | 4 MB de coste de lectura de `.gitignore` |

- Un paso es una regla probada o un estado del comparador. También se cobran los caracteres comparados y cada carpeta en la que se entra.
- El coste de un `.gitignore` suma bytes comprimidos, descomprimidos y 512 fijos.
- Al agotar un tope de `.gitignore` se dejan de aplicar reglas y sale `limit-reached` con `params.limit: "gitignore"`.

### `.gitignore` propio, sin `ignore`
`ignore` convierte las reglas en expresiones regulares, y una línea hostil (`**/a/` repetido) lo cuelga. El comparador propio no usa expresiones regulares ni vuelta atrás: avanza a la vez todos los estados del patrón. Las pruebas lo comparan con `git check-ignore`.

### `DecompressionStream`, sin `fflate`
Con 1 MB de bloques deflate vacíos, `fflate` tardaba 24 s; como no producen nada, ningún tope de tamaño lo corta. El descompresor de la plataforma ya viene en Node y en los navegadores admitidos. Se le dan trozos de 512 bytes y la salida se corta al pasar del tope. No se leen más de 1 MB y 64 KB comprimidos por archivo. `fflate` solo se usa para crear el zip al exportar.

## Análisis
Ocurre en `packages/engine/src/parsing`. Usa `web-tree-sitter` y no ejecuta el código analizado.

### Uso
`createCodeParser(host).parse(request, use)`:
- El motor no lee disco ni red. `GrammarHost` (`loadRuntime()` y `loadGrammar(id)`) le da los `.wasm` como bytes. `GrammarId` (en `model/project.ts`) es un texto: añadir un lenguaje no toca el análisis. `HighlightHost` (`loadHighlights(id)`) da las consultas al resaltado.
- Cada gramática se carga cuando se pide y una sola vez por host: el parser y el resaltador del mismo host comparten cargador. El runtime arranca una vez por proceso.
- `ParseRequest` lleva el texto, la gramática, `timeLimitMs`, una señal (`CancelSignal`; vale un `AbortSignal`) y un reloj `now`. El motor no lee la hora.
- El árbol solo vive dentro de `use`, que es síncrono. Se libera al volver, aunque `use` lance. No se puede guardar. El código con errores de sintaxis no lanza.
- Cada análisis crea su propio `Parser`.

### Resultados
`parse` devuelve:
- `parsed` con `value` (lo que devolvió `use`).
- `timeout`: se pasó el límite.
- `cancelled`: la señal estaba activa.
- `crashed` con `cause`: este archivo ha roto el runtime. Quien llama debe terminar el worker, crear otro y seguir con el resto sin reintentar ese archivo.

Rechaza con:
- `GrammarLoadError` (con `grammarId`): no carga la gramática, porque falla el host o tree-sitter rechaza los bytes. Se puede reintentar si falló el host o si lo que llegó no empieza como un `.wasm` (por ejemplo, la página de acceso de una red): no se guarda. Si es un `.wasm` y tree-sitter lo rechaza, el fallo queda guardado. Quien llama marca ese lenguaje como no analizable.
- `RuntimeLoadError`: no arranca el analizador, sea cual sea la gramática. Se puede reintentar, salvo que otro código haya llamado antes a `Parser.init`. No hay que pasar al archivo siguiente: fallará igual.
- `RuntimeCrashedError`: el runtime ya había muerto antes de este archivo, que no se ha analizado. Hay que crear otro worker y reintentar el archivo.

### Resaltado
`createHighlighter(host)` (`highlighter.ts`) pide un host que sea `GrammarHost` y `HighlightHost`. `highlight` recibe lo mismo que `parse`, más `maxTokens`.
- Devuelve `done` (con `tokens` e `isPartial`), `timeout`, `cancelled` o `crashed`.
- Cada token es `{ start, end, name }`: posiciones de la cadena y captura de `highlights.scm` sin la arroba. Van ordenados y sin solaparse. A igual rango gana el patrón posterior. El tono lo decide la web.
- `isPartial`: se llegó a `maxTokens` o se descartaron coincidencias.
- Rechaza como `parse`, y con `HighlightQueryError` si no hay consulta o no compila. El parser sigue sirviendo.
- Cada consulta se compila una vez por resaltador. Si lo que llega como consulta empieza por `<`, es una página: no se guarda y se vuelve a pedir.
- Topes: 256 coincidencias a medias (`MATCH_LIMIT`) y 2.000 niveles de árbol (`MAX_START_DEPTH`); lo más hondo queda sin tonos.
- Tiempo: `timeLimitMs` cuenta análisis y consulta, no la carga. Se mira en los avisos de tree-sitter y al acabar la consulta. La garantía final es el vigilante de fuera.

### Pila y memoria propias
`runtime.ts` crea la memoria del wasm y coloca una pila de 4 MiB, en vez de las de serie.
- La pila de serie son 64 KiB pegados a los datos. Con unos 4 KB de `;!` se desborda y pisa los datos: el análisis se cuelga o sigue con la memoria dañada, sin avisar. tree-sitter libera recursivamente. Con 4 MiB, el motor de JavaScript agota antes su pila y lanza `RangeError`, sin tocar la memoria.
- Tope de memoria de 512 MiB (inicial, 32 MiB). Hay entradas de pocos KB que piden más de 2 GB; con tope, el runtime aborta antes de agotar la pestaña. Un aborto se trata como `crashed`.
- Depende de `__stack_pointer` y de `malloc`, que `web-tree-sitter` 0.27.3 deja alcanzar. Si no están, el arranque falla con `RuntimeLoadError`. Al cambiar de versión hay que comprobarlo.
- Nadie más debe llamar a `Parser.init` en el mismo worker: sin la pila propia, el arranque falla.
- Tras un `crashed`, los objetos del wasm se guardan sin liberar, para que el `FinalizationRegistry` de `web-tree-sitter` no lance sobre un runtime muerto.

### Límites
- El corte por tiempo se evalúa en los avisos de progreso de tree-sitter. No es una garantía: hace falta un vigilante fuera del worker que lo termine.
- El límite no cubre la carga de la gramática ni lo que hace `use`.
- La memoria del wasm no encoge hasta terminar el worker.

### `skipLibCheck`
Los dos `tsconfig` del motor lo activan: el `.d.ts` de `web-tree-sitter` nombra tipos de Emscripten y del DOM que no existen con `lib: ["es2024"]`. No rompe la barrera de pureza: es una opción de tipos de dependencias y no afecta a `src`. Comprobado: `fetch`, `process` y `document` siguen sin compilar en `src`. `runtime.ts` declara a mano el trozo de `WebAssembly` que usa.

### Gramáticas: `pnpm grammars`
Ejecuta `scripts/copy-grammars.mjs [destino]`. Por defecto copia a `apps/web/public/grammars`, carpeta ignorada por git. Escribe:
- `runtime.wasm`, el de `web-tree-sitter`.
- `typescript`, `tsx`, `javascript`, `python` y `csharp`: un `.wasm` y un `.scm` cada uno. El `.scm` junta las consultas de resaltado del paquete en el orden de su `tree-sitter.json`. TypeScript y TSX usan las de `tree-sitter-javascript` 0.23.1, dependencia de `tree-sitter-typescript`.
- `LICENSES.txt`, con la licencia de cada paquete copiado.

Lee todo antes de escribir, para no dejar una copia a medias. Falla con un mensaje si falta algo o el destino está vacío. Los scripts `dev` y `build` de la web lo ejecutan antes de Next.

### Proyectos de prueba
`fixtures/projects/` tiene `ts-basic`, `js-basic`, `py-basic` y `cs-basic`, que usan las pruebas del análisis. `ts-basic`, `js-basic` y `py-basic` llevan un `expected.json` con lo que debe sacar el adaptador. `node scripts/expected-fixtures.mjs` lo reescribe con lo que sale hoy, así que hay que revisarlo a mano.

`py-workspace` (con `src`, dos servicios, relativos e `import *`) y `py-api` (los tres marcos de Python) prueban lo mismo en Python.

`ts-workspace` es un proyecto con varios paquetes para probar el enlazador. `ts-api` prueba los endpoints: los cuatro marcos, montajes entre archivos y falsos amigos (`axios`, `Map`, `supertest`). Sus `expected.json` tienen otro formato, resumido en líneas (`files`, `exports`, `relations` y `diagnostics`, entre otros). El mismo script los reescribe.

`cs-basic` lleva también su `expected.json`, y el mismo script lo reescribe. `cs-workspace` (dos `.csproj`, `global using`, un `partial` y una interfaz inyectada) y `cs-api` (controladores y Minimal APIs) prueban las relaciones y las rutas de C#, con el formato resumido.

`facts` mezcla Node, Python y .NET para probar los hechos. Su `expected.json` lleva `facts`, con cada origen como `archivo:línea`, y `diagnostics`. El mismo script lo reescribe.

`fixtures/broken/` tiene código roto: llave sin cerrar, archivo cortado, conflicto de Git, vacío, codificación mala y Flow. En Python: cortado, conflicto de Git, vacío, codificación mala, sangría mezclada, Python 2 y un docstring y un paréntesis sin cerrar. En C#: llave y cadena sin cerrar, archivo cortado, conflicto de Git, vacío y codificación mala.

`sample` es el ejemplo de la web: un taller inventado. Tiene una aplicación de TypeScript y dos servicios: `services/estimates` (Python con FastAPI) y `services/notices` (C# con Minimal API). El zip lleva 35 archivos (34 analizados y 1 ignorado) y pesa 18,7 kB: 156 símbolos, 16 endpoints y 5 entidades. `scripts/pack-sample.mjs [destino]` la empaqueta como `taller.zip`, por defecto en `apps/web/public/sample` (fuera de git). Salen siempre los mismos bytes. No entran `node_modules`, `__pycache__`, `.venv`, `bin`, `obj` ni los `.env*`, salvo `.env.example`. `dev` y `build` de la web lo ejecutan. El `.gitignore` del ejemplo descarta `scratch/`, que está en git a propósito: un cambio nuevo ahí necesita `git add -f`.

Las pruebas cargan los `.wasm` desde `node_modules` con un host propio en `packages/engine/test/node-host.ts`.

Para la entrada hay tres zips, cada uno con su `ORIGEN.md`: `fixtures/github/slugify-main.zip` (descargado de GitHub), `fixtures/windows/compress-archive.zip` (hecho con PowerShell 5.1, que separa con `\`) y `fixtures/malicious/unsafe-paths.zip`. Las bombas las genera cada prueba.

## Web
`apps/web` (`@glosa/web`, privado). Next 16.5.3, React 19.3.1 y Tailwind 4.3.5 (con `@tailwindcss/turbopack`).
- Depende de `@glosa/engine`, `idb` 8.0.4 (ver «Guardado»), `markdown-it` 15.2.0 y `dompurify` 3.5.2 (ver «`SafeMarkdown`»), y `diff` 9.0.0 (ver «Comparación»).
- `src/storage`: los proyectos guardados y sus borradores. `src/search`: el índice del buscador.
- `src/features/readme`: el editor de README.
- `src/features/diagrams`: la pantalla de diagramas, el lienzo y la tabla (ver «Pantalla de diagramas» y «Lienzo de diagramas»).
- `scripts/check-headers.mjs`: `check:headers <url>` comprueba cabeceras y CSP de una web en marcha (ver `docs/despliegue.md`).
- `vercel.json`: `supportsCancellation` para la ruta `/api/repo`.
- `src/app`: `layout.tsx`, `page.tsx` (`/`), `proyecto/` (`/proyecto`), `privacidad/` (`/privacidad`), `api/repo/` (ver «Repositorios de GitHub»), las páginas de error, `globals.css`, `fonts.ts` y `favicon.ico`.
- `src/components` y `src/fonts`: piezas y fuentes (ver «Interfaz»). `components/screens` son las pantallas (ver «Pantallas») y `components/reference`, las partes de la referencia (ver «Referencia y ficha»).
- `src/input`: de lo que da el navegador a un `ProjectInput`.
- `src/project`: el estado del proyecto abierto.
- `src/navigation`: la vista, en el fragmento de la URL.
- `src/worker`: el análisis en un Web Worker (ver «Worker»).
- `bench/`: banco de medidas sobre las pantallas. Resultados y uso en `docs/pruebas/tree-sitter-en-worker.md`.
- `src/texts`: textos de la interfaz en español, repartidos por pantalla (ver «Textos»).
- `src/proxy.ts` y `src/server/csp.ts`: la CSP (ver abajo).
- `next.config.ts`: cabeceras, imágenes y ajustes de Next.
- `test`: pruebas de Vitest.
- `e2e`: pruebas de Playwright. `app.spec.ts` y `races.spec.ts` recorren la entrada, la revisión, el análisis y el resumen. `reference.spec.ts` y `reference-limits.spec.ts`, la referencia. `saved.spec.ts` y `saved-limits.spec.ts`, el guardado. `search-speed.spec.ts`, la velocidad del buscador. `system.spec.ts`, el sistema visual. `export.spec.ts` y `privacy.spec.ts` (con sus `-limits`), exportar y privacidad. `journey.spec.ts`, el recorrido entero. `readme.spec.ts` y `readme-limits.spec.ts`, el editor de README; `readme-diff.spec.ts` y `readme-diff-limits.spec.ts`, la unión y las diferencias. `diagrams.spec.ts` y `diagrams-limits.spec.ts`, el lienzo; `diagrams-screen.spec.ts` y `diagrams-screen-limits.spec.ts`, la pantalla de diagramas. `bundle.spec.ts` falla si el JavaScript inicial de `/` pasa de 200 kB o si llegan a la portada `fflate`, el generador de Markdown, `markdown-it`, DOMPurify, `diff`, dagre o los textos de una pantalla que se carga tarde.
- Los dos `tsconfig` de la web llevan `skipLibCheck`, por los tipos de `web-tree-sitter`. No afecta a la pureza del motor.

Dos configuraciones de TypeScript, ambas con `types: ["node"]` y `lib` con DOM:
- `tsconfig.json`: `src` y los tipos que genera Next. Lleva `jsx: react-jsx` y el plugin de Next.
- `tsconfig.node.json`: `e2e`, `test` y los archivos de configuración (`next.config.ts`, `playwright.config.ts`, `vitest.config.ts`). Permite importar con la extensión `.ts`.

`typecheck` ejecuta `next typegen` antes de `tsc`: los tipos de las rutas se generan en `.next/types` y el `tsconfig.json` los incluye.

Playwright (`playwright.config.ts`) tiene tres proyectos: `chromium`, `webkit` y `mobile` (Pixel 7 a 360 px). Arranca `next start` en el puerto 3100 con el GitHub de mentira cargado (ver «Repositorios de GitHub»), por lo que necesita un build previo, y no reutiliza un servidor ya abierto.

### CSP
- Cada petición pasa por `src/proxy.ts`. Genera un nonce aleatorio y pone la CSP en la petición (Next lee de ahí el nonce) y en la respuesta. Sobrescribe la que mande el cliente.
- La política está en `buildDocumentCsp` (`src/server/csp.ts`): `default-src 'self'`, scripts con nonce y `'strict-dynamic'`, `'wasm-unsafe-eval'`, estilos con nonce, `object-src 'none'`, `base-uri 'none'`, `frame-ancestors 'none'`, entre otras.
- `'unsafe-eval'` solo se añade si `NODE_ENV` vale exactamente `development`.
- No lleva `upgrade-insecure-requests`: WebKit lo aplica en `http://localhost` y rompe la página.
- El matcher cubre todo salvo `/_next/static/` y la ruta exacta `/api/repo`. Las peticiones de prefetch también llevan CSP.
- `/_next/static/*` recibe una CSP fija desde `next.config.ts` (`STATIC_ASSET_CSP`), porque un worker se rige por la CSP de su propio script.
- Todo se renderiza por petición (`connection()` en el layout), también el 404: una página prerenderizada no lleva nonce.
- Next prerenderiza un `_global-error` interno sin nonce. El proxy reescribe `/_global-error` a la ruta inexistente `/no-encontrado` y responde nuestro 404. Un `global-error.tsx` propio no lo sustituye.
- Otros ajustes en `next.config.ts`: `images.unoptimized` (sin optimizador, `/_next/image` responde 404), `poweredByHeader: false`, `agentRules: false`, `experimental.agentUpgrade: false`, y las cabeceras `X-Content-Type-Options: nosniff` y `Referrer-Policy: no-referrer`.
- En `next dev` aparecen violaciones de `style-src` por los estilos que Next inyecta; en producción no.
- Comprobada en Vercel (1.12).

## Interfaz
Los requisitos están en `docs/specs/fase-1/1.7-sistema-visual.md`.

### Color y letra
- Los únicos colores son los tokens de `globals.css`: `paper`, `leaf`, `ink`, `faded`, `verdigris`, `minium` y `tint`. El `@theme` borra los de Tailwind.
- El tema es el del sistema, con `prefers-color-scheme`. No hay botón ni script.
- Literata (texto) y Commit Mono (código) están en `src/fonts`, recortadas y con su licencia. `fonts.ts` las carga con `next/font/local`. Commit Mono no se precarga. El origen y el recorte, en `src/fonts/ORIGEN.md`.

### Piezas (`src/components`)
| Archivo | Qué hay |
|---|---|
| `annotated-code.tsx` | `AnnotatedCode`: código con notas y llaves. |
| `place-notes.ts` | Cálculo puro: orden, carriles, posición de las notas y trazo de la llave. |
| `header.tsx` | Cabecera. Por debajo de 900 px, secciones e índice van en un `dialog`. |
| `index-nav.tsx` | Índice, también con carpetas que se abren y «Ver más». |
| `code-view.tsx` | Unas líneas de un archivo sobre `AnnotatedCode`, con tonos. |
| `comment.tsx` | Pinta un comentario como texto. |
| `button.tsx`, `text-link.tsx` | Botón (principal, secundario y discreto, `quiet`) y enlace. |
| `safe-markdown.tsx` | `SafeMarkdown`: Markdown a HTML saneado. |
| `notice.tsx`, `empty-state.tsx`, `progress.tsx` | Aviso, estado vacío y progreso. |
| `error-view.tsx` | Página de error, para `error.tsx` y `global-error.tsx`. No enseña el mensaje del error. |

«Saltar al contenido» mueve el foco a `#contenido` sin cambiar el fragmento de la URL. Sin JavaScript es un enlace normal.

### Código anotado
- Hay un solo DOM, en orden de lectura: el código se parte detrás de la última línea de cada nota y la nota va ahí. Las que tienen un rango no válido van al final, sin llave.
- Del servidor llega cada nota bajo sus líneas, con la llave tumbada (`data-layout="flow"`).
- Desde 900 px de ventana, y si el bloque mide al menos 34 rem, el navegador mide líneas y notas y pasa a `margin`.
- En el margen las notas van por la altura de la punta de su llave y no se tapan.
- La colocación va por CSSOM (`element.style`) y atributos de SVG: la CSP no admite `style` en el HTML del servidor.
- Se vuelve a medir con `ResizeObserver`, al cambiar de ancho y al cargar las fuentes.
- Desde 300 líneas, el código se pinta por tramos de 100 al acercarse a la pantalla. El tramo de una línea señalada o con nota se pinta siempre. Lo no pintado no lo encuentra el buscador del navegador.

## Pantallas
Los requisitos están en `docs/specs/fase-1/1.8-subir-revisar-y-analizar.md`.

| Dónde | Qué hay |
|---|---|
| `/` (`home.tsx`, `repo-form.tsx`, `saved-projects.tsx`) | Soltar un `.zip` o una carpeta, elegirlos con un botón, pegar un repositorio de GitHub o abrir el ejemplo. Lista de guardados. |
| `/proyecto#vista=cobertura` (`coverage.tsx`) | Qué falta por documentar (ver «Vista de cobertura»). |
| `/proyecto#vista=revision` (`review.tsx`, `tree.tsx`) | Cuentas, avisos y árbol, para incluir y excluir. |
| `/proyecto` mientras analiza (`analysis.tsx`) | Fase, archivo y cuántos van. Cancelar. Si falla, reintentar. |
| `/proyecto#vista=referencia` (`reference.tsx`) | Referencia y ficha. Se abre al terminar un análisis. |
| `/proyecto#vista=readme` (`features/readme/readme-screen.tsx`) | El README por secciones (ver «Editor de README»). |
| `/proyecto#vista=diagramas` (`features/diagrams/diagrams-screen.tsx`) | Los cinco diagramas, sus filtros, su tabla y sus descargas (ver «Pantalla de diagramas»). |
| `/proyecto#vista=resumen` (`summary.tsx`) | Archivos por lenguaje, símbolos, endpoints, relaciones, porcentaje documentado y avisos. |
| `/proyecto#vista=exportar` (`export.tsx`) | Qué lleva el zip y su descarga (ver «Exportar y copiar»). |
| `/privacidad` (`privacy.tsx`) | Qué se queda y qué sale (ver «Privacidad»). |

- `input/sources.ts`: con `showDirectoryPicker` o al soltar, recorre la carpeta sin entrar en lo que descarta `omittedFolderReason`. Con `webkitdirectory`, lo descarta después. Se para en 20.000 archivos. El motor se importa al usarlo, para que no llegue a la portada.
- El ejemplo es `/sample/taller.zip`. Se descarga una vez.
- Los textos de los códigos del motor (fallos, saltos, avisos y topes) están en `es-project.ts`; los de entrada y del worker, en `es.ts`.
- Las tablas de los esquemas se ven en el diagrama de entidades (ver «Pantalla de diagramas»).

### Textos
| Archivo de `src/texts` | Qué lleva |
|---|---|
| `es.ts` | Portada y navegación: viaja con la primera carga. |
| `es-shell.ts` | La marca, los avisos y las frases de las páginas de error. |
| `es-project.ts` | Proyecto abierto y sus pantallas de análisis. |
| `es-reference.ts` | Referencia y buscador. |
| `es-readme.ts` | Editor de README y su vista previa. |
| `es-diagrams.ts` | Diagramas. |
| `es-export.ts` | Exportar. |
| `es-privacy.ts` | Privacidad. |

- Cada pantalla que se carga tarde importa su archivo, y este no se vuelve a juntar en `es`. Si no, sus textos cuentan en el JavaScript inicial de `/`.
- Next copia en el trozo de `error` y de `global-error` todo el archivo que importen, y esos trozos viajan con la portada. Por eso sus textos van en `es-shell.ts` y usan `BrandBar` (`components/brand-bar.tsx`) y no `Header`, que arrastraba el panel y el índice (unos 5 kB comprimidos).
- Una pantalla nueva lleva archivo nuevo y su marca en `e2e/bundle.spec.ts`.
- Los lenguajes admitidos se escriben una vez, en `languageNames` (`es.ts`); `supported()` los enumera en los textos. `test/languages.test.ts` falla si se registra un lenguaje y los textos no lo nombran.

### Estado del proyecto
`project/store.ts` vive fuera de React, porque dura más que una página. `use-project.ts` lo conecta.
- Estados: `idle`, `opening`, `review`, `analyzing`, `failed` y `done`. Para los guardados, `restoring`, `saved`, `missing` y `unreadable`.
- Cada acción gasta un número: lo que termina tarde no pinta encima.
- `overrides` guarda solo lo que difiere de lo propuesto. Cambiarlo tras analizar conserva el resumen y la revisión avisa.
- Cancelar un análisis vuelve a `review`, también si ya había un resumen.
- Solo se guarda el proyecto analizado (ver «Guardado»). Al recargar, `/proyecto` lo abre por el identificador del fragmento.

### Fragmento
`navigation/fragment.ts` es el único sitio que lo lee y lo escribe, y donde se registran las vistas (`VIEWS`). Cambia de vista con `history.pushState`, no con `location.hash`: Next ignora las entradas sin su estado y deja pintada la página anterior. Una dirección escrita a mano llega sin estado: se le copia el de la anterior antes de numerarla, porque si se vuelve a ella sin él, Next recarga la página y se pierde el proyecto abierto.
- Forma: `#vista=referencia&modulo=<ruta>&simbolo=<id>&linea=<n>&proyecto=<uuid>`. `proyecto` es el guardado abierto: va al final y es un número al azar.
- En `#vista=diagramas` lleva además `tipo`, `carpeta`, `simbolo`, `nivel` y `sentido` (ver «Parámetros e historial»).
- Está roto si pasa de 8.000 caracteres, si `modulo` o `simbolo` van vacíos o si `linea` no es un número válido. La pantalla dice además que está roto si el símbolo, el archivo o la línea no existen.
- La posición de cada entrada del historial la guarda y la devuelve la aplicación.
- Cada entrada lleva un número en `history.state` (`glosaEntry`). Al recargar se sigue desde el número de la entrada actual, no desde cero. Si no, se repetían números y «Atrás» perdía lo apuntado. Al volver a una entrada posterior, la cuenta sube hasta ella.

## Referencia y ficha
Los requisitos están en `docs/specs/fase-1/1.10-referencia-y-ficha.md`.

### De dónde salen los datos
- `project/reference.ts` llama una vez por proyecto a `buildReference(model)`, en el hilo principal, y monta los índices (archivos, carpetas, símbolos, nombres, relaciones y endpoints). El motor se importa entonces.
- El código sale de `sources` del proyecto guardado en memoria.
- Los archivos que fallaron salen en el índice con su motivo.
- El constructor enseña también las llamadas de `new` apuntadas en su clase.
- La ficha enseña los parámetros que documenta el comentario de una clase.

| Dónde | Qué hay |
|---|---|
| `components/reference/home.tsx` | Endpoints y módulos por carpeta. |
| `components/reference/module.tsx` | Comentario, imports, quién lo importa, endpoints, símbolos y código. |
| `components/reference/symbol.tsx` | Ficha: firma, comentario, parámetros, retorno, errores, miembros, herencia, código y llamadas (seguras y posibles). |
| `components/reference/parts.tsx` | Enlaces, «Ver más» (de 100 en 100), margen y enlace a GitHub. |
| `project/notes.ts` | Notas al margen del código: a qué llama y qué lanza. Hasta 24. |
| `project/comment.ts` | Parte un comentario en párrafos, listas y código, entre acentos simples o dobles. El HTML queda como texto. `{@link X}` enlaza si `X` es un único símbolo. |

- Con sobrecargas, complejidad, modificadores y errores vistos salen de todas las firmas. Las separadas por más de 8 líneas van en bloques de código distintos.
- Los enlaces a GitHub van a la rama o a `HEAD`, en otra pestaña y sin `Referer`.

### Código y tonos
- `project/code.ts` convierte texto y tokens en líneas. Tres tonos: comentario apagado; palabra clave y literal en negrita; el resto normal. Una línea de más de 5.000 caracteres se corta y lo dice.
- `project/highlight.ts` pide los tonos cuando el bloque se acerca a la pantalla y los guarda mientras dura el proyecto. Hasta que llegan, o si fallan, el código va sin tonos.

## Editor de README
Los requisitos y los límites conocidos están en `docs/specs/fase-2/2.3-editor-de-readme.md` y `docs/specs/fase-2/2.4-diferencias-con-el-readme.md`. El motor no cambia.

| Archivo de `features/readme` | Qué hace |
|---|---|
| `readme-screen.tsx` | La pantalla: plantilla, copiar y descargar, secciones, las que quedan fuera, foco y anuncios. |
| `section.tsx` | Una sección: botones, vista previa o campo, llave y notas. |
| `notes.tsx` | De qué archivo y línea sale cada dato, conflictos y pendientes. |
| `session.ts` | El README abierto de un proyecto y su guardado. |
| `draft.ts` | El borrador (`ReadmeDraft`), su comprobación y las cuentas sobre él. Sin React ni motor. |
| `in-zip.tsx` | El README dentro del zip de Exportar. |
| `diff/existing.ts` | Busca el README que ya había y dice si se puede leer. |
| `diff/choices.ts` | Qué elecciones guardadas siguen encajando. |
| `diff/merge-view.tsx`, `diff/entry.tsx` | «Unir con el tuyo»: las entradas, sus elecciones y el resultado. |
| `diff/compare.ts`, `diff/diff-view.tsx`, `diff/load.ts` | La diferencia por líneas y la descarga de `diff`. |

### Dos modos
- Sin README no hay elección. Con un `README.md` leído se ofrece «Unir con el tuyo» (`merge`, el de entrada) y «Hacer uno nuevo» (`new`). Plantilla, secciones y textos editados valen para los dos.
- Si hay README y no se puede leer (conflicto entre varios, excluido, demasiado grande o fallo de lectura), se dice el motivo y solo se hace uno nuevo.
- Se avisa si el README propio lleva algo que parece una clave (`redactSecrets`, no se tapa) o bytes que no son UTF-8.

### El resultado
`result()`, en `session.ts`, es la única función que lo da. Lo que se ve, se copia, se descarga y va en el zip sale de ella.
- Al unir: `mergeReadme` sobre las secciones que entran y `renderMerge` con las elecciones que encajan.
- En «nuevo»: `renderReadme`.
- Para `mergeReadme`, una sección editada cuenta como `ready`, o `empty` si está en blanco. La unión solo se repite si cambian la plantilla, las secciones o ese estado.

### Unir
- Las entradas van en el orden del resultado y dicen si son solo tuyas, de los dos o solo de Glosa. De 40 en 40.
- En las de los dos: «La mía», «La generada» y «Las dos». En las de Glosa: «Añadir» y «No añadir». Las tuyas no piden nada.
- Antes de aplicar «La generada» se dicen los subtítulos y los temas que se pierden.
- Al unir no hay subir, bajar ni quitar. «Añadir» una sección que no entraba la añade siempre; si ya tienes una parecida, queda en «Las dos».

### Elecciones
- Cada una guarda la sección, su valor y `own`: la huella (FNV-1a y longitud) de tu trozo, o `null` si era solo de Glosa. Solo se aplica si las dos coinciden: nunca pasa a otra sección.
- Al cambiar de plantilla, las de las secciones que salen esperan por si vuelven.
- Al quitar una sección (solo en «nuevo»), su elección se borra.
- Al leer el borrador, las que ya no encajan con tu texto se descartan y se dice.

### Comparación
`compareTexts` (`diff/compare.ts`) solo sirve para verla: no toca el resultado. Da `equal`, `spacing` (solo cambian espacios finales, saltos o líneas en blanco de los bordes), `lines` o `too-big`.

| Tope | Valor |
|---|---|
| `MAX_EDITS` | 600 líneas cambiadas |
| `MAX_DIFF_MS` | 15 ms para `diffLines` |
| `MAX_LINES` | 20.000 líneas entre las dos |
| `MAX_SHOWN` | 2.000 líneas de cada una, en `too-big` |

- En `too-big` salen una debajo de la otra y se dice cuántas líneas faltan.
- Cada línea lleva escrito de quién es. Desde 8 iguales seguidas (`FOLD_FROM`) se pliegan.
- En pantalla, de 100 en 100 filas, y una línea se corta a los 2.000 caracteres.

### Pantalla
- «README» va en la cabecera detrás de «Referencia» (`VIEWS`, en `navigation/fragment.ts`).
- Plantillas: esencial, completa y portfolio. Empieza en completa. Cambiarla repone sus secciones y su orden, y conserva los textos editados.
- En «nuevo», cada sección se edita, se sube, se baja y se quita. Las que no entran salen aparte, con «Añadir», y vuelven a su sitio de la plantilla.
- El campo de edición es un `textarea` no controlado por React. Si el texto vuelve a ser igual que el generado, la sección deja de contar como editada.
- En una sección editada, las notas dicen que los datos son los de partida y no enseñan lo que falta. «Volver a lo generado» pide confirmar.
- Si el proyecto ya tiene README, se dice su ruta.
- «Copiar» (`CopyMarkdown`) y «Descargar README.md» usan `result()`. Si el resultado está vacío, no están disponibles. Al lado se cuentan los pendientes del texto.

### Sesión y borrador
- `session.ts` vive fuera de React: sobrevive al cambio de vista aunque el proyecto no se haya guardado. Hay una por proyecto; el motor se importa al crearla.
- El borrador lleva `version: 2`, `template`, `sections` (las que entran, en orden), `texts` (solo las editadas), `mode` y `choices`. Uno de la versión 1 se lee y se convierte (`merge`, sin elecciones). No se guardan las secciones en edición ni si el README va en el zip.
- Solo se escribe con el proyecto ya guardado. `project.tsx` lo avisa a la sesión (`attach`), sea cual sea la vista.
- Se guarda con cada cambio, de una escritura en una. Lo cambiado mientras tanto sale al acabar. No espera: WebKit cortaba la escritura empezada al recargar.
- Al ocultar la página (`pagehide` y `visibilitychange`) se vuelve a escribir lo pendiente.
- «Borrador guardado» sale 500 ms después de la última escritura (`SETTLED_MS`).
- La primera vez que va con un guardado, se lee su borrador, salvo que ya se haya cambiado algo. Si no se entiende o es de otra versión, se dice y se empieza desde lo generado. No se sobrescribe hasta que haya un cambio.
- Las sesiones con cambios sin guardar quedan apuntadas. Al reabrir su guardado se sigue con ellas, para que una vieja no pise a una nueva.
- Si no se guarda (fallo, guardado borrado o más de 1.000.000 de caracteres editados, `MAX_DRAFT_CHARS`), se dice arriba y junto al campo, y los cambios siguen en memoria.
- El navegador pregunta antes de cerrar (`beforeunload`) solo si se perderían cambios: el guardado falla, o el proyecto abierto no está guardado.

### Borrado y varias pestañas
- `deleteProject` y `deleteAllProjects` borran el borrador en la misma transacción que el proyecto.
- Los identificadores borrados se envían a las demás pestañas por `BroadcastChannel` (canal `glosa`). Para ellos, `saveDraft` ya no escribe.
- Si el aviso no ha llegado, `saveDraft` comprueba en la misma transacción si el proyecto existe y, si no, borra lo escrito.
- `listProjects` borra además los borradores sin proyecto.
- Con dos pestañas sobre el mismo proyecto, gana la última que escribe.

### `SafeMarkdown`
`components/safe-markdown.tsx` es el único sitio que convierte Markdown en HTML. Usa `markdown-it` con `html: false` y después DOMPurify, con listas cerradas de etiquetas y atributos. El resultado entra como nodos. Las dos librerías se importan al necesitarlas; si falla, se puede reintentar.
- **HTML del texto:** se ve como texto.
- **Enlaces:** `http://`, `https://` y `mailto:` se abren en otra pestaña, sin `referrer` ni `opener`. Los `#` enfocan el título sin cambiar la URL. El resto, también los relativos, se ve y no se puede seguir.
- **Imágenes:** no se piden. Sale su texto alternativo y que es una imagen.
- **Títulos:** se desplazan `headingOffset` niveles, sin saltos y como mucho `h6`. Las anclas van en `data-anchor`, no en `id`, con nombres como los de GitHub. Los repetidos se numeran (`uso-1`) en todo el README visible.
- **Tablas y código:** van en un bloque que se desplaza y admite foco. La alineación sale como `align`, porque la CSP no admite `style`.

## Pantalla de diagramas
Los requisitos están en `docs/specs/fase-2/2.9-pantalla-de-diagramas.md`. El motor no cambia.

| Archivo de `features/diagrams` | Qué hace |
|---|---|
| `diagrams-screen.tsx` | La pantalla: preparar, colocar, cancelar, errores, grupos, ciclo elegido y cambio entre dibujo y tabla. |
| `type-nav.tsx` | Los cinco tipos, cada uno con su frase. |
| `params.ts` | Lee y escribe los parámetros del fragmento. |
| `filters.tsx` | Los filtros de cada tipo. En estrecho empiezan plegados y dicen cuántos hay puestos. |
| `function-picker.tsx`, `functions.ts` | El buscador de la función de partida y las cinco propuestas. |
| `lists.tsx` | La lista de carpetas, para abrirlas y cerrarlas, y la de ciclos. |
| `empty.ts` | Qué se dice si sale vacío o sin líneas, y qué filtro quitar. |
| `export-panel.tsx`, `png.ts`, `file-name.ts` | SVG, PNG, Mermaid y el nombre del archivo. |
| `keep-focus.ts` | El rescate del foco. |
| `session.ts` | Prepara el grafo (`buildGraph`) y recuerda peticiones, filtros y grupos. |

### Los cinco tipos
Dependencias (el de entrada), clases, llamadas, entidades y arquitectura.

| Tipo | Filtros |
|---|---|
| Dependencias | Carpeta, pruebas y paquetes externos. |
| Clases | Carpeta, pruebas y solo clases con relaciones. |
| Llamadas | Función, profundidad de 1 a 4, sentido, «Incluir llamadas con varios destinos posibles» y pruebas. |
| Entidades | Carpeta y pruebas. |
| Arquitectura | Pruebas. |

- En llamadas, sin función elegida no se pide nada: se proponen las cinco con más relaciones. El buscador enseña 8. La lista de funciones se prepara en la página, por tandas de 2.000.
- La ficha de una función, método o constructor enlaza con «Ver sus llamadas en un diagrama».
- La función de partida lleva doble borde y lo dice la leyenda, también en lo descargado.
- Los grupos se abren y cierran desde el lienzo, el teclado y la lista de carpetas. «Volver al agrupado automático» lo deshace. La arquitectura no lo admite.
- En dependencias salen los ciclos, de mayor a menor. Elegir uno lo destaca y lo centra. Con carpeta, distingue «ninguno pasa por ella» de «no hay».
- Los textos de vacío solo afirman lo que se ha mirado: con una carpeta o sin las pruebas, lo dicen.
- El dibujo anterior se queda a la vista, atenuado, hasta que llega el nuevo.

### Parámetros e historial
| Parámetro | Valores | Si falta | Historial |
|---|---|---|---|
| `tipo` | `clases`, `llamadas`, `entidades`, `arquitectura` | dependencias | Añade entrada |
| `simbolo` | la función de partida (solo llamadas) | ninguna | Añade entrada |
| `carpeta` | una carpeta (dependencias, clases y entidades) | todo el proyecto | Sustituye |
| `nivel` | de 1 a 4 (llamadas) | 2 | Sustituye |
| `sentido` | `llama`, `la-llaman` (llamadas) | ambos | Sustituye |

Un valor desconocido se dice y se usa el de por defecto.

### En memoria
- Las casillas (pruebas, externos, solo con relaciones y llamadas con varios destinos) no van en el enlace: recargar las pierde.
- Se guardan por entrada del historial, con los grupos tocados a mano y si se veía la tabla. Una entrada nueva hereda las casillas, sin grupos ni tabla.
- De cada proyecto se recuerda un diagrama por petición, con su colocación, hasta 8 (`MAX_KEPT`). Sobra el que más tiempo lleva sin usarse.

### Preparar el grafo
- Hasta 20.000 módulos, símbolos y relaciones en total (`LARGE_MODEL`), se prepara en la página.
- Con más, lo prepara el worker de colocación (ver «Colocación»), también los ciclos.
- El worker recibe una copia recortada del modelo (`worker/diagram-model.ts`), en trozos de 4.000 (`PART_SIZE`), soltando el hilo entre uno y otro. Lleva módulos, símbolos, relaciones, archivos, endpoints, entidades y los datos de Docker. De módulos, símbolos y archivos solo van algunos campos: sin comentarios ni parámetros. De cada símbolo viajan también `typeParameters` y `decorators`, que `symbolKeys` necesita.
- La copia se manda una vez y sirve para las peticiones siguientes.
- Se suelta al cambiar de proyecto o dejar de verlo (`forgetDiagram`, desde `project/store.ts`). También se pierde si el worker se termina.

### Llevárselo
- SVG, PNG y Mermaid de lo que se ve, con sus filtros y grupos. Mermaid, además, se copia. Sin colocación solo hay Mermaid.
- SVG y PNG salen en el tema elegido, claro de entrada.
- El PNG no pasa por un `<img>`, que la CSP prohíbe: `png.ts` lee el SVG del motor y lo pinta en un `canvas`. La CSP no cambia.
- El PNG sale al doble, sin pasar de 8.192 px de lado ni de 32 millones de píxeles. Si hay que bajarlo, se dice.
- Si el SVG trae algo que `paint` no sabe pintar (`unpaintable`), o el navegador no puede, no se descarga un PNG incompleto: falla y ofrece el SVG.
- El archivo se llama `<proyecto>-<tipo>.<extensión>`, válido en Windows.
- Pedir dos veces seguidas lo mismo da un solo archivo (`AGAIN_AFTER_MS`, 1 s).

### Rescate del foco
`useKeepFocus` lo comparten la pantalla, el buscador de funciones y el panel de descargas. Si desaparece lo que tenía el foco, pasa a la marca `data-focus-home` de la zona (`data-focus-region`) más cercana y, si no, al título.

## Lienzo de diagramas
Los requisitos están en `docs/specs/fase-2/2.8-lienzo.md`.

| Archivo de `features/diagrams` | Qué hace |
|---|---|
| `diagram-table.tsx` | La tabla. |
| `nodes.ts` | Lo que el lienzo y la tabla dicen igual de una caja: a dónde lleva y en qué carpeta está. |
| `canvas/diagram-canvas.tsx` | El lienzo: `<svg>`, controles, foco, teclado, leyenda y ayuda. |
| `canvas/parts.tsx` | Cajas, grupos, líneas, textos y leyenda. |
| `canvas/view.ts` | Las cuentas de mover y ampliar, sin DOM. |
| `canvas/navigate.ts` | A qué caja lleva cada flecha. |
| `canvas/use-gestures.ts` | Rueda, arrastre y dedos. |
| `canvas/memory.ts` | Lo que se ve en cada entrada del historial. |
| `canvas/load.ts` | La descarga aparte del lienzo. |

La colocación la hace un worker (ver «Colocación»). El lienzo se descarga al abrir un proyecto, para que esté sin red.

### Qué pinta la escena y qué pone el lienzo
- De `diagramScene` salen cajas, textos, grupos, líneas, puntas, trazos y leyenda. Cada caja se recorta como en el SVG exportado.
- El lienzo pone los colores, por clase de CSS para seguir el tema. Pone el foco, los nombres accesibles y el destacado de vecinas.
- La leyenda va fuera del dibujo y no repite lo omitido: eso lo dice la pantalla.

### Mover y ampliar
- Todo el dibujo cuelga de un solo `<g>`. Mover y ampliar solo cambia su `transform`: las cajas no se vuelven a pintar.
- Tamaño entre 10 % y 400 %. «Ver entero» no pasa del 100 %. Si para caber bajara del 70 %, empieza al 70 % sobre la caja con más relaciones.
- Se amplía con `Ctrl` o `Cmd` y la rueda, con pellizco y con los botones. Se mueve arrastrando, con dos dedos y con el teclado. La rueda sola lo mueve si el foco está dentro. Un dedo desplaza la página.
- Los oyentes de rueda y toque son nativos, para poder llamar a `preventDefault`. Solo los que lo llaman van sin `passive`.
- El alto sale de la hoja de estilos, con medidas que el lienzo pone por CSSOM.
- Al cambiar de tamaño la ventana se conserva el centro.

### Foco y teclado
- El tabulador entra una vez: en la última caja visitada o en la primera. La cabecera de un grupo abierto también recibe el foco.
- Flechas: la caja más cercana en esa dirección. `Mayús` y flechas, entre las unidas. `Ctrl` y flechas mueven el lienzo. `Inicio` y `Fin`, primera y última. `+`, `-` y `0`, el tamaño.
- `Intro` o clic abre la documentación de la caja en la referencia. `Ctrl` o `Cmd` y clic, en otra pestaña. Una caja con documentación es `link`; un grupo, `button`; el resto, `img`.
- La caja con foco se ve entera: se mueve el lienzo y, si hace falta, la página.
- El nombre de cada caja dice tipo, nombre, carpeta, cuántas relaciones entran y salen y si está en un ciclo.

### Tabla
- «Ver como tabla» la enseña en lugar del dibujo. También sale si la colocación falla o se cancela.
- Una fila por línea: de, hacia, tipo, certeza y ciclo. Cada caja dice su carpeta y enlaza a su documentación.
- Aparte, las cajas sin relaciones y, si las cajas llevan filas, lo que hay dentro. De 100 en 100.

### Lo que se recuerda
Solo en memoria, no en la URL. Además de lo de «En memoria»:
- Con cada diagrama, el resultado de colocarlo, también si falló o se canceló.
- Por colocación y entrada del historial: caja, tamaño, centro y si tenía el foco.
- Por entrada del historial: cuántas filas de la tabla se habían desplegado.

## Guardado
Los requisitos de esta sección y las dos siguientes están en `docs/specs/fase-1/1.11-buscador-cobertura-y-guardado.md`.

- `storage/projects.ts` es el único que toca IndexedDB. Base `glosa`, versión 2 (`DB_VERSION`). Cada versión añade lo suyo en `upgrade`: lo guardado con la 1 se conserva.
- Tres almacenes: `projects` (ficha: nombre, origen, fecha y tamaño), `contents` (el `StoredProject`) y `drafts` (el borrador del README, con la clave del proyecto). Ficha y contenido se escriben en la misma transacción, y los tres se borran en la misma. La lista solo lee las fichas y, de los borradores, las claves (ver «Borrado y varias pestañas»).
- Se guarda solo al terminar un análisis, después de pintar el resultado. Cada análisis crea un guardado nuevo.
- Al abrir, el hilo principal lee el contenido y el worker lo valida con `readStoredProject` (mensaje `open`). Responde el proyecto, `stored-version` o `stored-invalid`.
- Una ficha que no se entiende sale como dañada y solo se puede borrar.
- Topes: 150.000 símbolos y relaciones (`MAX_SAVED_ITEMS`) y 60.000.000 caracteres de código (`MAX_SAVED_CHARS`). Por encima no se intenta (`too-large`).
- Sin sitio (`quota`) o sin IndexedDB (`unavailable`), el proyecto se usa igual y un aviso dice que no se ha guardado. No se borra nada por su cuenta.
- Abrir la base tiene un plazo de 10 s. Si otra pestaña pide una versión nueva, se suelta.
- Un proyecto reabierto no tiene «Revisión»: los archivos originales no se guardan.

## Buscador
- Se abre con el botón de la cabecera, `Ctrl+K`, `⌘K` o `/` (este, fuera de los campos). `components/search.tsx` descarga el diálogo (`search-dialog.tsx`) al abrirlo.
- `search/index.ts` es un índice invertido propio de símbolos, módulos y endpoints, por nombre, ruta y resumen. Solo en memoria. Sustituye a `minisearch`, que está en `PLAN.md` 3.1: con 20.000 símbolos, buscar dos palabras tardaba 150 ms. Se prepara en la primera apertura, por tandas de 250.
- Busca por principio de palabra y por trozos de `camelCase`, sin mayúsculas ni tildes, con una errata desde 5 letras.
- Primero el nombre exacto (antes el que se llama así entero que el que solo acaba así: la clase `Signer` antes que el campo `Serializer.signer`), luego lo exportado y luego la puntuación: pesa más el nombre que la ruta y la ruta que el resumen. A igualdad, el orden del proyecto. Enseña 20 y «Ver más».
- Solo usa los primeros 100 caracteres y 8 términos.

## Vista de cobertura
- `project/coverage.ts` prepara las filas a partir de `model.coverage`; no mide nada.
- `coverage.tsx` enseña el porcentaje, la tabla por módulo (ordenable) y lo que falta, con sus motivos. De 100 en 100.
- El porcentaje redondea hacia abajo, y nunca da 0 si hay algo documentado. Sin nada que contar, no hay porcentaje.

## Exportar y copiar
Los requisitos de esta sección y las dos siguientes están en `docs/specs/fase-1/1.12-exportar-privacidad-y-despliegue.md`.

- La pantalla pide la exportación a `project/store.ts` y este al supervisor. El mensaje `export` lleva el modelo, sin las fuentes. El worker llama a `exportProject`, manda el avance y entrega los bytes sin copiarlos.
- Solo hay una a la vez. Sigue si se cambia de vista. La cortan «Cancelar», otro proyecto u otro trabajo. Cancelar con el worker ya ocupado lo termina y crea otro.
- Un fallo termina el worker. El proyecto sigue abierto y se puede reintentar.
- En un módulo y en la ficha de un símbolo, `components/reference/copy.tsx` copia su Markdown con `createSectionRenderer`, en la página. Si el navegador no deja o no contesta en 2 s, enseña el texto para copiarlo a mano.
- Las claves en nombres de archivo no se tapan: salen en lo exportado, y la pantalla lo dice.

### El README en el zip
- `features/readme/in-zip.tsx` usa la misma sesión que el editor. La casilla viene marcada y dice si es el unido o el nuevo. El texto es el de `result()`.
- La descarga espera a que se lea el borrador. Si falla la carga del README, se puede reintentar o descargar el zip sin él.
- Desmarcada, o con el resultado vacío, el zip no lleva `README.md`.
- Avisa si el README lleva algo que parece una clave, si el borrador guardado no se pudo leer y si se descartaron elecciones. Lo escrito a mano va tal cual.

## Privacidad
- `/privacidad` explica qué se queda, qué sale, qué guarda el servidor y qué registra el alojamiento. La tabla de la especificación dice qué prueba sostiene cada frase.
- «Borrar todo» vacía los proyectos guardados, con sus borradores, y dice cuántos hay. `use-saved-projects.ts` lo comparte con la portada.
- La página dice que lo cambiado en el README se guarda en el navegador, y que un enlace de un README lleva a donde ponga el texto.

## Sin red
Con un proyecto abierto, referencia, README, diagramas, buscador, cobertura y exportar siguen funcionando. Lo que se descarga tarde se pide al abrirlo:
- La referencia y el diálogo del buscador.
- El lienzo (`loadCanvas`) y el worker de colocación (`prepareLayout`).
- `markdown-it` y DOMPurify (`loadMarkdown`, en `components/screens/project.tsx`).
- `diff` (`loadDiff`, en el mismo sitio).
- Las gramáticas y consultas de color de sus lenguajes (`warmUp`, en `project/store.ts`).
- Si la red falla, `worker/grammar-host.ts` reintenta con la copia del navegador (`cache: "force-cache"`).

Límite: sin red y con el worker recreado, el código sale sin colores en WebKit.

## Repositorios de GitHub
Los requisitos están en `docs/specs/fase-1/1.9-repositorios-de-github.md`. El navegador pide el zip a `POST /api/repo` y lo abre como cualquier otro, con origen `github` (`ref` es `HEAD` si no se elige rama).

### Campo de la portada
- Dos campos: la dirección y, opcional, la rama, etiqueta o commit. `input/github.ts` (puro, lo comparten formulario y ruta) interpreta la dirección y rellena la rama. Lo que no es un repositorio se dice sin pedir nada.
- Los campos no llevan `name`: un envío suelto del formulario no pondría el repositorio en la URL.
- `fromGitHub` (`input/sources.ts`) cuenta los bytes, permite cancelar y corta en 40 MB. Si el flujo se rompe, o acaba bien pero el zip no trae su registro final, deduce la causa: sin conexión, demasiado grande, demasiado lento o GitHub no responde.
- Lo escrito, el avance y el fallo viven en `project/store.ts`, no en la portada. Si la descarga falla o se cancela, vuelve el proyecto que hubiera. Si acaba con la persona en otra pantalla, no se la mueve: la portada enseña un enlace.

### La ruta
`app/api/repo/route.ts` pone las dependencias. La lógica está en `server/repo.ts`.

- Valida: `Origin` del mismo sitio y `Sec-Fetch-Site: same-origin` si viene (403); `Content-Type: application/json`, cuerpo de 2 kB como mucho, solo `owner`, `repo` y `ref`, con patrones estrictos (400).
- Sale solo por `server/outbound.ts`, el único sitio del servidor con `fetch`: `https` y `codeload.github.com`, sin redirecciones, credenciales ni cabeceras del visitante.
- Topes: 40 MB contados sobre lo que llega, y 55 s en total (`maxDuration` es 60).
- Streaming: antes de contestar 200 comprueba la firma de zip. Solo lee de GitHub cuando el navegador pide más. Un corte acaba en error, no en un final limpio; Vercel, en cambio, lo cierra como completo, y por eso la web mira el final del zip. Si el visitante cancela, corta la descarga.
- Errores: JSON `{ code }` de una lista cerrada. Registros: una línea con el código y la duración.
- Límite (`server/rate-limit.ts`): por IP (`x-forwarded-for`), 10 peticiones válidas cada 10 minutos y 2 a la vez; 429 con `Retry-After`. Está en memoria de cada instancia, así que es orientativo. En cada petición se borran las IP cuya ventana ha pasado y no están descargando. Hay un tope de 5.000. La duración máxima declarada de la ruta es de 60 s.
- Está fuera del proxy porque, con él delante, Next guardaba hasta 10 MB del cuerpo antes de llamar a la ruta. No responde documentos.
- `outbound.ts` importa `server-only`; en Vitest, un alias apunta a la copia vacía que trae Next.

### Los E2E no salen a la red
- El servidor de prueba carga `e2e/fake-github.cjs`, que sustituye `fetch`: responde por `codeload.github.com` y hace fallar cualquier otro host.
- `e2e/global-setup.ts` para todo si la respuesta no lleva la marca `x-fake-github`.
- En el navegador, `e2e/fixtures.ts` aborta y hace fallar toda petición a `/api/repo` que la prueba no haya simulado.
- La ruta de verdad se prueba en el build en `e2e/repo-server.spec.ts`.

## Worker
Está en `apps/web/src/worker`. Habla el protocolo del motor. Un supervisor lo vigila desde el hilo principal.

| Archivo | Qué hace |
|---|---|
| `supervisor.ts` | Hilo principal. `open`, `analyze`, `restore`, `cancel`, `progress`, `highlight`, `exportDocs`, `cancelExport`, `layout`, `cancelLayout`, `diagram`, `cancelDiagram`, `forgetDiagram` y `prepareLayout`. Sin React; worker y reloj inyectados. |
| `diagram-model.ts` | La copia recortada del modelo y los mensajes de los diagramas, que son de la web y no del protocolo del motor. |
| `browser.ts` | El supervisor con el `Worker` y los temporizadores del navegador. |
| `engine.worker.ts` | Entrada del worker. Crea el único `createCodeParser` y el único `createHighlighter`, con el mismo host. |
| `handler.ts` | Lo que hace con cada mensaje: `openInput` para el inventario, `analyzeProject` para analizar, `highlight` para los tonos, `exportProject` para el zip (mensaje `export`), `layoutDiagram` para colocar (mensaje `layout`) y `readStoredProject` para abrir un guardado (mensaje `open`), y `buildDiagram` y `cyclesOf` para los grafos grandes (mensajes `diagram*`). |
| `read-ahead.ts` | Lectura adelantada de carpetas. |
| `grammar-host.ts` | Pide los `.wasm` a `/grammars` en el mismo origen. |

El worker conserva la entrada abierta: con la misma no repite el inventario. Solo hay un trabajo a la vez. La colocación de diagramas va aparte, en otro worker.

El script del worker sale de `/_next/static/`, así que se rige por la CSP fija: `default-src 'none'; connect-src 'self'; script-src 'self' 'wasm-unsafe-eval'`.

### Lectura adelantada
En una carpeta, mientras se analiza un archivo se piden los siguientes: hasta 8 (`AHEAD_FILES`) y 8 MB (`AHEAD_BYTES`). Un zip no la usa. Un archivo que no se pudo abrir al recorrer la carpeta va marcado `unreadable` y falla al leerlo, para que quede anotado.

### Vigilante
El supervisor pone un plazo a cada paso. Si vence, termina el worker.

| Paso | Plazo | Si vence |
|---|---|---|
| Arranque | 15 s | Falla (`worker-start`). |
| Inventario, o hasta el primer aviso de progreso | 60 s | Falla (`internal`). |
| Carga de runtime o gramática | 30 s | Se salta la gramática. |
| Lectura de un archivo | 10 s | Se salta (`read-error`). |
| Análisis de un archivo | 3 s (2 del motor y margen) | Se salta (`timeout`). |
| Enlazar y generar | 60 s | Falla (`internal`). |

El tope de 120 s del análisis lo pone el motor, y cada intento tiene los suyos.

### Reinicios
Cada reinicio empieza el análisis de cero y manda en `avoid` lo que hay que saltar. Como mucho, 5 (`too-many-restarts`).
- Un archivo que rompe el runtime, o un worker que muere al analizarlo, se salta a la primera.
- Si el worker muere al cargar o al leer, se reintenta hasta 2 veces y después se salta la gramática o el archivo.
- Si nunca se ha llegado a analizar nada y se cuelga una carga, se prueba con otra gramática una vez. Si no la hay, o también se cuelga, falla (`load-timeout`).

### Cancelar
Termina el worker y crea otro al momento. Abrir o analizar cancela lo anterior.

### Tonos
- El mensaje `highlight` lleva además el lenguaje y el texto, así que vale cualquier worker. La gramática la elige el adaptador.
- Topes: 2 s del motor y 100.000 tokens.
- De uno en uno y nunca con un trabajo en marcha. Lo que ya no mira nadie no se pide. Abrir o analizar descarta lo pendiente.
- Vigilante: 5 s, más 30 s la primera vez de cada gramática en ese worker. Si vence, o si el archivo rompe el runtime, se termina el worker.

### Colocación
El supervisor lleva un segundo worker, con el mismo script, para el mensaje `layout` y los grafos de proyectos grandes.
- **Por qué aparte:** un diagrama lento no corta un análisis, una exportación ni los tonos.
- **Cuándo se crea:** al abrir un proyecto (`warmUp` llama a `prepareLayout`), para que sirva sin red. Si no existe al pedir una colocación, se crea entonces.
- **Uno cada vez:** pedir otro cancela el anterior.
- **Tope de 5 s** (`layoutTimeMs`): `layoutDiagram` es síncrono y solo se corta terminando el worker. Al vencer, se termina, se crea otro y el resultado es `layout-timeout`. El proyecto sigue abierto.
- **Cancelar:** contesta `cancelled` al momento y no termina el worker: sin red, el siguiente podría no arrancar. El cancelado acaba con el plazo que le quedaba y el siguiente espera. Si ya hay uno cancelado sin terminar y se cancela otro, el worker se termina y se crea otro.
- **Fallos:** un error del worker o una respuesta `failure` dan `internal`. También si no contesta en 15 s (`bootTimeMs`) antes de empezar a contar los 5 s.
- **Con un grafo delante:** los 5 s de la colocación empiezan cuando el worker acaba de prepararlo. Mientras, el plazo es de 60 s (`stepTimeMs`).
- **Plazo de un grafo:** 75 s (`bootTimeMs` más `stepTimeMs`). Si vence o falla, la pantalla ofrece reintentar.

## Barreras de pureza
El motor no debe importar React, Next ni módulos de Node, ni usar red ni DOM. Hay dos barreras.

1. Configuración de TypeScript: `types: []` y `lib: ["es2024"]` en `src` impiden que `process`, `fetch` o `document` compilen.
2. Prueba de arquitectura (`test/architecture.ts` y `test/architecture.test.ts`): `findViolations` recorre el texto de cada archivo de `src` y señala:
   - importaciones de `react`, `react-dom`, `next`, `node:*` y módulos internos de Node;
   - globales prohibidos (`fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `document`, `window`, `navigator`, `localStorage`, `sessionStorage`), también vía `globalThis`, `self` o `window`;
   - directivas `/// <reference ...>`, porque cargan tipos de Node o del DOM y anulan la primera barrera.

   No usa la API del compilador de TypeScript. `architecture-limits.test.ts` cubre entradas límite y tiempos.

### Lenguajes y marcos
`test/architecture-names.test.ts` (con `architecture-names.ts`) mira el código, no los comentarios. Los lenguajes salen del registro.
- Los generadores no tienen condiciones por lenguaje. Solo se dejan pasar tres cosas para enseñar: en un `texts.ts`, la pareja identificador y nombre y «Node.js»; en `markdown.ts`, la lista `INFO` de etiquetas de bloque.
- `linking/` no nombra ningún lenguaje, extensión ni marco web.

### Capas del motor
`test/architecture-layers.test.ts` usa `findLayerViolations` (en `test/architecture.ts`) para comprobar quién importa a quién (R13). Cada carpeta puede importar lo suyo y además esto:

| Carpeta | Puede importar |
|---|---|
| `model` | `zod` |
| `parsing` | `model`, `web-tree-sitter` |
| `input`, `security`, `generators` | `model` |
| `analysis` | `model`, `smol-toml`, `yaml` |
| `generators/export` | `model`, `generators`, `fflate` |
| `generators/readme` | `model`, `generators`, `markdown-it` |
| `generators/diagrams` | `model`, `generators`, `@dagrejs/dagre` |
| `adapters` | `model`, `parsing` |
| `adapters/python` | `model`, `parsing`, `smol-toml` |
| `linking` | `model` y `adapters/types` |
| `explain` | `model`, `security`, `zod` |
| `protocol.ts` | `model` |

`index.ts` y `analyze.ts` no tienen restricción, porque unen piezas. Una carpeta o archivo que no esté en la tabla falla. Un `import()` con nombre calculado también. De estas carpetas, hoy existen `model`, `input`, `parsing`, `adapters`, `linking`, `analysis`, `security` y `generators`.

### Límites aceptados del detector
No es un analizador sintáctico. Los detalles están en la cabecera de `test/architecture.ts`.
- Una expresión regular tras `)` se lee como división. Si lleva un acento grave, se puede perder el resto del archivo; `fetch` lo sigue parando el compilador.
- Un miembro propio llamado `fetch`, `window` o `document` puede dar un falso positivo. Se renombra.
- Con muchas `=/[` sin cerrar el tiempo es cuadrático. Solo se analiza nuestro `src`.
- `findViolations` no ve `import()` con nombre calculado (lo señala la comprobación de capas) ni el acceso indirecto a `globalThis`.

## Cadena de suministro
En `pnpm-workspace.yaml`:
- `minimumReleaseAge: 4320` (3 días) con `minimumReleaseAgeStrict`.
- `strictDepBuilds`, `dangerouslyAllowAllBuilds: false` y `allowBuilds` con las cuatro gramáticas en `false`: ningún script de instalación ni compilación. Las gramáticas traen `node-gyp-build` para un enlace nativo que no se usa; solo se leen sus `.wasm`.
- `autoInstallPeers: false` y `saveExact: true`: versiones exactas, sin peers automáticos.

Dependencias del motor: `web-tree-sitter` 0.27.3, `zod` 4.6.7, `fflate` 0.8.4, `smol-toml` 1.9.1, `yaml` 2.9.1, `markdown-it` 15.2.0 y `@dagrejs/dagre` 3.1.5. Dependencias de desarrollo del motor: `mermaid` 13.0.0, `fast-check` 5.0.1, `typescript` 7.1.2, `vitest` 5.1.2, `vite` 8.4.4, `@types/node` 24.19.5 y las gramáticas `tree-sitter-typescript` 0.23.2, `tree-sitter-javascript` 0.25.0, `tree-sitter-python` 0.25.0 y `tree-sitter-c-sharp` 0.25.0. Biome 2.6.11 va en la raíz.

La web lleva además `markdown-it` 15.2.0 y `dompurify` 3.5.2 para la vista previa, y `diff` 9.0.0 para la comparación. Añade, para pruebas, `@testing-library/dom` 10.4.2, `@testing-library/react` 16.3.3, `@testing-library/user-event` 14.6.15, `happy-dom` 21.0.4 y `fast-check` 5.0.1. También `@axe-core/playwright` 4.14.1, `@playwright/test` y `playwright-core` 1.66.1, `@types/react` 19.3.4 y `@types/react-dom` 19.3.0. `@types/react`, `@types/react-dom` y `playwright-core` están fuera del `PLAN.md` 3.1 original, anotados después y pendientes del visto bueno de Unai.

## CI
`.github/workflows/ci.yml`, en pull requests y en push a `main`, con permisos de solo lectura y acciones fijadas por hash. Tres jobs en `ubuntu-latest` con Node 24:
- `calidad`: `pnpm install --frozen-lockfile`, `pnpm check` y `pnpm typecheck`.
- `pruebas`: `pnpm install --frozen-lockfile` y `pnpm test`.
- `build-e2e` (20 minutos), repetido a la vez para `chromium`, `webkit` y `mobile`, los tres proyectos de Playwright: instala su navegador con `playwright install --with-deps`, y ejecuta `pnpm build` y los E2E de ese proyecto. Si uno falla, los otros terminan. Un proyecto nuevo en `playwright.config.ts` hay que añadirlo también aquí.

`.github/dependabot.yml` revisa npm y GitHub Actions cada semana, con espera de 3 días y agrupando menores y parches.

## Archivos de texto
`.gitattributes` fuerza fin de línea LF y marca `fixtures/**` como sin normalizar.
