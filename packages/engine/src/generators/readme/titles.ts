// La lista cerrada de títulos conocidos (R22). Van ya normalizados: en minúsculas, sin tildes y
// sin signos. El primero de cada grupo es el tema principal.
import type { ReadmeSectionId } from "./types";

const GROUPS: [ReadmeSectionId[], string[]][] = [
  [
    ["intro"],
    [
      ...["introduccion", "introduction", "descripcion", "description", "resumen", "overview"],
      ...["acerca de", "about", "about the project", "about this project", "sobre el proyecto"],
      ...["que es", "what is it"],
    ],
  ],
  [
    ["demo"],
    [
      ...["demo", "demostracion", "live demo", "demo en vivo", "vista previa", "preview"],
      ...["captura", "capturas", "capturas de pantalla", "screenshot", "screenshots"],
    ],
  ],
  [
    ["stack"],
    [
      ...["tecnologias", "tecnologia", "tecnologias usadas", "tecnologias utilizadas"],
      ...["stack", "stack tecnico", "stack tecnologico", "tech stack", "technologies"],
      ...["technology", "built with", "hecho con", "construido con", "herramientas", "tools"],
    ],
  ],
  [
    ["decisions"],
    [
      ...["decisiones", "decisiones tecnicas", "decisiones de diseno", "design decisions"],
      ...["decisiones de arquitectura", "technical decisions", "architecture decisions"],
      ...["por que", "why"],
    ],
  ],
  [
    ["requirements"],
    [
      ...["requisitos", "requisito", "requisitos previos", "prerrequisitos", "requirements"],
      ...["prerequisites", "system requirements", "antes de empezar", "before you begin"],
      ...["dependencias", "dependencies", "necesitas", "que necesitas", "what you need"],
    ],
  ],
  [
    ["install"],
    [
      ...["instalacion", "instalar", "como instalar", "como instalarlo", "install", "setup"],
      ...["installation", "installing", "how to install", "set up", "setting up"],
      ...["configuracion inicial", "como se instala"],
    ],
  ],
  // Los que suelen explicar cómo se instala y cómo se arranca.
  [
    ["install", "usage"],
    [
      ...["puesta en marcha", "getting started", "quick start", "quickstart", "inicio rapido"],
      ...["primeros pasos", "empezar", "como empezar", "comenzar", "arranque rapido"],
    ],
  ],
  [
    ["usage", "install"],
    [
      ...["arrancar", "arranque", "como arrancar", "ejecutar", "ejecucion", "como ejecutar"],
      ...["como ejecutarlo", "ejecutar en local", "como ejecutarlo en local", "en local"],
      ...["run", "running", "how to run", "run locally", "running locally", "development"],
      ...["local development", "desarrollo", "desarrollo local", "ejecutarlo", "arrancarlo"],
      ...["como arrancarlo", "como se arranca", "como se ejecuta", "correr", "como correr"],
      ...["como correrlo", "levantar", "como levantar", "como levantarlo", "lanzar"],
      ...["como lanzar", "como lanzarlo"],
    ],
  ],
  [
    ["usage"],
    [
      ...["uso", "usage", "use", "como usar", "como usarlo", "how to use", "utilizacion"],
      ...["como se usa"],
      ...["comandos", "commands", "scripts", "scripts disponibles", "available scripts"],
      ...["ejemplos", "examples"],
    ],
  ],
  [
    ["environment"],
    [
      ...["variables de entorno", "variables", "entorno", "environment", "env", "env variables"],
      ...["environment variables", "configuracion", "configuration", "configurar", "config"],
    ],
  ],
  [
    ["docker"],
    [
      ...["docker", "con docker", "usando docker", "using docker", "with docker", "contenedores"],
      ...["docker compose", "containers", "despliegue con docker"],
    ],
  ],
  [
    ["tests"],
    [
      ...["tests", "test", "testing", "pruebas", "probar", "como probar", "running tests"],
      ...["como probarlo", "como se prueba", "como se verifica", "verificacion"],
      ...["run tests", "ejecutar pruebas", "ejecutar tests", "lanzar pruebas", "lanzar tests"],
      ...["como ejecutar pruebas", "como ejecutar tests", "como lanzar pruebas"],
      ...["como lanzar tests", "correr pruebas", "correr tests", "como correr pruebas"],
      ...["como correr tests", "pasar pruebas", "pasar tests", "ejecucion de pruebas"],
      ...["ejecucion de tests"],
    ],
  ],
  [
    ["endpoints"],
    [
      ...["endpoints", "api", "rutas", "routes", "api reference", "api endpoints"],
      ...["referencia api", "referencia de la api", "endpoints de la api"],
    ],
  ],
  [
    ["structure"],
    [
      ...["estructura", "estructura del proyecto", "structure", "project structure", "carpetas"],
      ...["estructura de carpetas", "folder structure", "organizacion", "project layout"],
      ...["arquitectura", "architecture"],
    ],
  ],
  [["license"], ["licencia", "license", "licence", "licencia y autoria", "copyright"]],
];

const TOPICS = new Map(
  GROUPS.flatMap(([ids, phrases]) => phrases.map((phrase) => [phrase, ids] as const)),
);

/** Ningún título conocido es más largo: así normalizar tiene tope. */
const MAX_TITLE = 200;

/** Las partes de un título que trata varias cosas, como «Instalar y probar». */
const SEPARATOR = /[&/,+|:;]| [-–—] | (?:y|e|and) /;

/** Sin HTML, enlaces, emojis, lo que va entre paréntesis, tildes ni lo que no sea letra delante. */
function normalize(title: string): string {
  let text = title
    .replace(/<[^<>]*>/g, " ")
    .replace(/!\[[^[\]]*\](?:\([^()]*\))?/g, " ")
    .replace(/\[([^[\]]*)\](?:\([^()]*\))?/g, "$1")
    .replace(/:[a-z0-9_+-]+:/gi, " ");
  for (let previous = ""; previous !== text; ) {
    previous = text;
    text = text.replace(/\([^()]*\)/g, " ");
  }
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/^\P{L}+/u, "")
    .replace(/\s+/g, " ");
}

const words = (text: string) => text.replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Lo que se le añade a un título sin cambiar su tema, como en «Arrancar la web en local». */
const OBJECT =
  / (?:(?:el|la|the|este|this) (?:proyecto|web|app|aplicacion|servidor|project|application|server)|actual|localmente|locally|en local|local|rapid[ao])$/;
/** En «Run the tests» o «Lanzar las pruebas» no cambian nada. */
const ARTICLES = /(?:^| )(?:el|la|los|las|the|your)(?= )/g;

/** Los identificadores de licencia habituales, con sus versiones. */
const LICENSE_ID =
  /^(?:mit|isc|zlib|unlicense|apache(?: v?2(?: 0)?)?|[al]?gpl(?: ?v?[23](?: 0)?)?(?: only| or later)?|bsd(?: [234](?: clause)?)?|mpl(?: v?2(?: 0)?)?|cc0(?: 1 0)?|cc by(?: nc)?(?: sa| nd)?(?: [34] 0)?)$/;
const LICENSE_WORD = /(?:^| )(?:licencia|license|licence)(?= |$)/;

/** «MIT License» o «Licencia Apache 2.0»: la palabra y un identificador, y nada más. */
function isLicenseName(text: string): boolean {
  const rest = text.replace(LICENSE_WORD, "");
  return rest !== text && LICENSE_ID.test(rest.trim());
}

function lookup(phrase: string): ReadmeSectionId[] | undefined {
  let text = phrase;
  // Dos veces: «running the project locally».
  for (let times = 0; times < 2 && !TOPICS.has(text); times += 1) text = text.replace(OBJECT, "");
  return TOPICS.get(text) ?? (isLicenseName(text) ? ["license"] : undefined);
}

function topicsOfPhrase(phrase: string): ReadmeSectionId[] | undefined {
  const text = words(phrase);
  return lookup(text) ?? lookup(text.replace(ARTICLES, "").trim());
}

/** Las secciones de las que habla un título; la primera es la principal. */
export function topicsOf(title: string): ReadmeSectionId[] {
  if (title.length > MAX_TITLE) return [];
  const text = normalize(title);
  const whole = topicsOfPhrase(text);
  if (whole) return whole;
  return [...new Set(text.split(SEPARATOR).flatMap((part) => topicsOfPhrase(part) ?? []))];
}
