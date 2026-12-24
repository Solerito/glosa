// El usuario y la clave escritos en una dirección: `***@`. Una pasada por cada tira sin espacios.

/** Sin espacios, comillas ni `<>`, que no van en una dirección. */
const TOKEN = /[^\s"'<>`]+/g;
/** `://`, o `//` al empezar algo. El grupo las conserva al partir. */
const MARKER = /(:\/\/|(?<![^=(,])\/\/)/;
/** `usuario:clave@servidor:puerto`, escrito sin `//`. */
const BARE =
  /(^|[=(,])[A-Za-z0-9._%+-]{1,64}:[^/@:]{1,256}@(?=[A-Za-z0-9.-]{1,253}:\d{1,5}(?![\w.]))/g;
/** Con `#` o `?` detrás y una `@` más allá, es más fácil que sea una clave. */
const PORT = /^\d{1,5}(?:\/|$)/;

/** Lo que sigue a `//`. Una clave puede llevar `/` y `@` sin codificar. */
function hideAfterSlashes(rest: string): string {
  const at = rest.indexOf("@");
  if (at < 0) return rest;
  const colon = rest.indexOf(":");
  const slash = rest.indexOf("/");
  // Sin nada antes de los dos puntos no hay servidor, así que no es un puerto.
  const isPort = colon > 0 && PORT.test(rest.slice(colon + 1));
  const hasPassword = colon >= 0 && colon < at && (slash < 0 || colon < slash) && !isPort;
  let last: number;
  if (hasPassword) {
    // La última `@` antes de la ruta que sigue al servidor.
    const path = rest.indexOf("/", rest.indexOf("@", colon));
    last = rest.lastIndexOf("@", path < 0 ? rest.length : path);
  } else {
    // Sin clave, el usuario no pasa de la ruta: `host/ruta@1.2` no lo es.
    const path = rest.search(/[/?#]/);
    last = rest.lastIndexOf("@", path < 0 ? rest.length : path);
  }
  return last < 0 ? rest : `***@${rest.slice(last + 1)}`;
}

function hideInToken(token: string): string {
  if (!token.includes("@")) return token;
  // Las posiciones impares son las marcas; lo que va detrás de una es una dirección.
  return token
    .split(MARKER)
    .map((part, i) => {
      if (i % 2 === 1) return part;
      return i === 0 ? part.replace(BARE, "$1***@") : hideAfterSlashes(part);
    })
    .join("");
}

export const hideUrlUsers = (text: string): string =>
  text.includes("@") ? text.replace(TOKEN, hideInToken) : text;
