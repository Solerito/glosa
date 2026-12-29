// Dónde está escrito un texto: lo que no puede ser una clave por el sitio que ocupa.

/** Lo que va delante de la ruta de un endpoint. */
const ROUTE =
  /(?:@(?:Get|Post|Put|Patch|Delete|Head|Options|All|Controller)|@[\w.]{1,40}\.(?:route|get|post|put|patch|delete)|\.(?:get|post|put|patch|delete|head|options|all|route|use|register|Map(?:Get|Post|Put|Patch|Delete|Group)?)|\[(?:Http(?:Get|Post|Put|Patch|Delete)|Route)|(?<![\w.])(?:path|re_path))[ \t]{0,4}\([ \t\r\n]{0,40}(?:[rRbBuUfF@$]{1,4})?$/;
const IMPORT = /(?<![\w.$])(?:from|import|require[ \t]{0,4}\(|import[ \t]{0,4}\()[ \t]{0,4}$/;
/** Con servidor, `https://…` o `//…`: es a dónde se llama, no la ruta de un endpoint propio. */
const ABSOLUTE = /^(?:[a-z][a-z0-9+.-]{1,20}:)?\/\//i;
/** Los que piden y no atienden: `requests.get("…")` o `axios.post("…")`. */
const CLIENT =
  /(?<![\w$])(?:axios|requests|httpx|superagent|got|ky|\$http|(?:this\._?|self\._?)?[hH]ttp(?:Client|Service)?)\.(?:get|post|put|patch|delete|head|options)[ \t]{0,4}\([ \t\r\n]{0,40}(?:[rRbBuUfF@$]{1,4})?$/;
const LOOK_BEHIND = 80;
/** Una llamada a un método, como `x.get("…")`, y un decorador, como `@app.get("…")`. */
const METHOD =
  /\.(?:get|post|put|patch|delete|head|options|all|use|register)[ \t]{0,4}\([ \t\r\n]{0,40}(?:[rRbBuUfF@$]{1,4})?$/;
const DECORATOR = /@[\w.]{1,60}[ \t]{0,4}\([ \t\r\n]{0,40}(?:[rRbBuUfF@$]{1,4})?$/;

const behind = (text: string, open: number) => text.slice(Math.max(0, open - LOOK_BEHIND), open);

/** La cadena que se abre en `open` es la ruta de un endpoint. */
export const isRoute = (text: string, open: number): boolean => {
  const before = behind(text, open);
  if (!ROUTE.test(before) || CLIENT.test(before)) return false;
  return !ABSOLUTE.test(text.slice(open + 1, open + 24));
};

/**
 * La cadena de `open` es el primer argumento de un método cualquiera, que lo mismo registra una ruta
 * que lee de una caché (fallo 56 de la 3.9).
 */
export const isMethodArgument = (text: string, open: number): boolean => {
  const before = behind(text, open);
  return METHOD.test(before) && !DECORATOR.test(before);
};

/** La cadena de `open` a `close` es un nombre: de un módulo, una clave, un índice o un método. */
export function isName(text: string, open: number, close: number): boolean {
  const before = behind(text, open);
  if (IMPORT.test(before)) return true;
  const after = close < 0 ? "" : text.slice(close + 1, close + 8);
  if (/^[ \t]{0,4}\(/.test(after)) return true;
  if (/[\w$)\]]\[$/.test(before) && after.startsWith("]")) return true;
  const isFirst = /(?:[{,][ \t\r\n]{0,60}|\n[ \t]{0,60})$/.test(before) || open === 0;
  return isFirst && /^[ \t]{0,4}:(?!:)/.test(after);
}
