// Las claves que se reconocen por su forma (R19 y R20 de la 1.5). Cada patrón empieza donde empieza
// una palabra y lo que repite no lleva nada obligatorio detrás, o está acotado: así ninguno retrocede
// sin límite.
import { type Finding, isPlaceholder } from "./finding";

interface Format {
  /** El primer grupo se conserva y el segundo se tapa. */
  pattern: RegExp;
  accepts?: (secret: string) => boolean;
  /** De una cadena de conexión: en C# se mira además que lo tapado esté escrito. */
  connection?: boolean;
  /** Aprendido con C#: solo con `extended`. */
  onlyExtended?: boolean;
  /** De la 3.8. */
  added?: boolean;
}

/**
 * Donde no sigue una palabra ya empezada. Un salto o un tabulador escritos, `\n`, no lo son, ni lo
 * que acaba otro escape: `\u0022`, `\x3d` o `%3D`.
 */
const START =
  "(?:(?<![A-Za-z0-9_-])|(?<=\\\\[nrt]|\\\\u[0-9a-fA-F]{4}|\\\\x[0-9a-fA-F]{2}|%[0-9a-fA-F]{2}))";
const key = (body: string, accepts?: Format["accepts"]): Format => ({
  pattern: new RegExp(`${START}()(${body})`, "g"),
  ...(accepts && { accepts }),
});

const hasDigit = (text: string) => /\d/.test(text);
/** Una versión o el número de una norma, como en «Bearer RFC6750». */
const NOT_A_TOKEN = /^(?:v?\d+(?:\.\d+)*|RFC\d+)\.?$/i;
/** Desde este largo, un `Bearer` con una cifra se tapa sea lo que sea, como en la 3.6. */
const MIN_BEARER = 16;
/** `host:8080?to=a@b`: un puerto y una consulta, no una contraseña que empieza por cifras. */
const PORT = /^(\d{1,5})[?#][\w.%-]{0,80}[=&]/;
const isPort = (value: string): boolean => Number(PORT.exec(value)?.[1] ?? Number.NaN) <= 65_535;
const notPlaceholder = (text: string) => !isPlaceholder(text);

const FORMATS: readonly Format[] = [
  // AWS
  key("(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])"),
  // GitHub y GitLab
  key("gh[pousr]_[A-Za-z0-9]{36,}"),
  key("github_pat_[A-Za-z0-9_]{22,}"),
  key("gl(?:pat|dt|rt|ptt)-[A-Za-z0-9_-]{20,}"),
  // Slack
  key("xox[abeoprs]-[A-Za-z0-9-]{10,}"),
  key("xapp-[A-Za-z0-9-]{20,}"),
  {
    pattern:
      /(hooks\.slack\.com\/services\/)(T[A-Za-z0-9_]{5,20}\/B[A-Za-z0-9_]{5,20}\/[A-Za-z0-9]{16,})/g,
  },
  // Los de los flujos de Slack y los de Discord, con su identificador (R9 de la 3.8).
  {
    pattern:
      /(hooks\.slack\.com\/(?:triggers|workflows)\/)(T[A-Za-z0-9_]{5,20}\/[A-Za-z0-9_]{5,30}\/[A-Za-z0-9_]{16,80}(?:\/[A-Za-z0-9_]{16,80})?)/g,
    added: true,
  },
  {
    pattern:
      /(discord(?:app)?\.com\/api\/(?:v\d{1,2}\/)?webhooks\/)(\d{16,22}\/[A-Za-z0-9_-]{40,200})/g,
    added: true,
  },
  // Stripe
  key("(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}"),
  key("whsec_[A-Za-z0-9]{24,}"),
  // OpenAI y Anthropic. Con una cifra: `sk-` también empieza nombres de clases de CSS.
  key("sk-[A-Za-z0-9_-]{20,}", hasDigit),
  // Google
  key("AIza[A-Za-z0-9_-]{35}"),
  key("GOCSPX-[A-Za-z0-9_-]{20,}"),
  key("ya29\\.[A-Za-z0-9_-]{20,}"),
  // npm y PyPI
  key("npm_[A-Za-z0-9]{36}"),
  key("pypi-AgE[A-Za-z0-9_-]{20,}"),
  // SendGrid, DigitalOcean y Shopify
  key("SG\\.[A-Za-z0-9_-]{16,64}\\.[A-Za-z0-9_-]{16,64}"),
  key("do[opr]_v1_[a-f0-9]{64}"),
  key("shp(?:at|ca|pa|ss)_[a-fA-F0-9]{32}"),
  // Telegram: el número del bot puede ir pegado a `bot`.
  { pattern: /(?<!\d)()(\d{8,10}:AA[A-Za-z0-9_-]{30,})/g },
  // JWT
  key("eyJ[A-Za-z0-9_-]{4,}\\.[A-Za-z0-9_-]{4,}\\.[A-Za-z0-9_-]*"),
  // Con una cifra o muy largo: «Bearer authentication» no es una clave. Con menos de 16, tampoco una
  // versión. Lo que sigue se mira sin consumirlo: en `Bearer Bearer x`, lo segundo empieza otro.
  {
    pattern: /([Bb]earer[ \t]{1,4})(?=([A-Za-z0-9._~+/=-]{4,}))/g,
    accepts: (token) =>
      !isPlaceholder(token) &&
      (token.length >= 32 ||
        (hasDigit(token) && (token.length >= MIN_BEARER || !NOT_A_TOKEN.test(token)))),
  },
  // La contraseña de una URL, hasta la última `@`. El usuario puede llevar otra, como `a@srv`, y
  // la contraseña `#` o `?`, salvo que lo de antes sea un puerto y lo de después, una consulta.
  {
    pattern: /(:\/\/[^\s/?#:"'`<>]{0,200}:)([^\s/"'`<>]{1,512})(?=@)/g,
    accepts: (password) => !isPort(password) && !isPlaceholder(password, true),
  },
  {
    pattern: /((?:AccountKey|SharedAccessKey|SharedAccessSignature)=)([^;"'`\s]{8,})/g,
    accepts: notPlaceholder,
  },
  // Cadenas de conexión: `…;Password=x;`.
  {
    pattern: /([;"'](?:Password|Pwd)=)([^;"'`\r\n]{1,200})(?=[;"'])/gi,
    accepts: notPlaceholder,
    connection: true,
  },
  // Con espacios alrededor del `=`, solo detrás de otro par que dice que es una de conexión.
  {
    pattern:
      /((?<![A-Za-z0-9_])(?:Data Source|Server|Host|Initial Catalog|Database|User Id|Uid)[ \t]{0,4}=[^;"'`\r\n]{0,200};(?:[^;="'`\r\n]{1,40}=[^;"'`\r\n]{0,200};){0,12}?[ \t]{0,4}(?:Password|Pwd)[ \t]{0,4}=[ \t]{0,4})([^;"'`\s]{1,200})/gi,
    // `Password = password;` es una variable.
    accepts: (value) => notPlaceholder(value) && !/^(?:password|pwd)$/i.test(value),
    connection: true,
    onlyExtended: true,
  },
  // Con espacios y la clave delante, si otro par de la misma cadena dice que es de conexión.
  {
    pattern:
      /(["'](?:Password|Pwd)[ \t]{0,4}=[ \t]{0,4})([^;"'`\s]{1,200})(?=[ \t]{0,4};[^"'`\r\n]{0,300}?(?<![A-Za-z0-9_])(?:Server|Data Source|Host|Initial Catalog|Database|User Id|Uid)[ \t]{0,4}=)/gi,
    accepts: notPlaceholder,
    connection: true,
    onlyExtended: true,
  },
  // Y sin comillas, al final de la línea.
  {
    pattern: /(;(?:Password|Pwd)=)([^;"'`\s]{1,200})(?=[\r\n]|$)/gi,
    accepts: notPlaceholder,
    connection: true,
  },
];

/** En `"password=\"" + x` lo que hay es una comilla escapada. */
const LONE_SLASHES = /^\\+$/;
/** `pwd=readPassword()` es una llamada. */
const NOT_WRITTEN = /^[A-Za-z_][\w.]{0,100}\(.{0,100}\)$/;

export function knownFormats(text: string, found: Finding[], extended: boolean): void {
  for (const { pattern, accepts, connection, onlyExtended, added } of FORMATS) {
    if (onlyExtended && !extended) continue;
    for (const match of text.matchAll(pattern)) {
      const [, kept = "", secret = ""] = match;
      if (accepts && !accepts(secret)) continue;
      // Una barra suelta es la de una comilla escapada, en cualquier lenguaje.
      if (connection && (LONE_SLASHES.test(secret) || (extended && NOT_WRITTEN.test(secret)))) {
        continue;
      }
      const start = match.index + kept.length;
      found.push({ start, end: start + secret.length, group: null, ...(added && { added }) });
    }
  }
}
