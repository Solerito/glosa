// Las claves que se reconocen por su forma (R19 y R20 de la 1.5). Cada patrón empieza donde empieza
// una palabra y lo que repite no lleva nada obligatorio detrás, o está acotado: así ninguno retrocede
// sin límite.
import { type Finding, isPlaceholder } from "./finding";

interface Format {
  /** El primer grupo se conserva y el segundo se tapa. */
  pattern: RegExp;
  accepts?: (secret: string) => boolean;
}

/** Donde no sigue una palabra ya empezada. Un salto o un tabulador escritos, `\n`, no lo son. */
const START = "(?:(?<![A-Za-z0-9_-])|(?<=\\\\[nrt]))";
const key = (body: string, accepts?: Format["accepts"]): Format => ({
  pattern: new RegExp(`${START}()(${body})`, "g"),
  ...(accepts && { accepts }),
});

const hasDigit = (text: string) => /\d/.test(text);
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
  // Con una cifra o muy largo: «Bearer authentication» no es una clave.
  {
    pattern: /([Bb]earer[ \t]{1,4})([A-Za-z0-9._~+/=-]{16,})/g,
    accepts: (token) => (hasDigit(token) || token.length >= 32) && !isPlaceholder(token),
  },
  // La contraseña de una URL, hasta la última `@`. El usuario puede llevar otra, como `a@srv`, y
  // la contraseña `#` o `?`, pero no detrás de lo que es un puerto.
  {
    pattern: /(:\/\/[^\s/?#:"'`<>]{0,200}:)([^\s/"'`<>]{1,512})(?=@)/g,
    accepts: (password) => !/^\d{1,5}[?#]/.test(password) && !isPlaceholder(password),
  },
  {
    pattern: /((?:AccountKey|SharedAccessKey|SharedAccessSignature)=)([^;"'`\s]{8,})/g,
    accepts: notPlaceholder,
  },
  // Cadenas de conexión: `…;Password=x;`.
  {
    pattern: /([;"'](?:Password|Pwd)=)([^;"'`\r\n]{1,200})(?=[;"'])/gi,
    accepts: notPlaceholder,
  },
  // Y sin comillas, al final de la línea.
  {
    pattern: /(;(?:Password|Pwd)=)([^;"'`\s]{1,200})(?=[\r\n]|$)/gi,
    accepts: notPlaceholder,
  },
];

export function knownFormats(text: string, found: Finding[]): void {
  for (const { pattern, accepts } of FORMATS) {
    for (const match of text.matchAll(pattern)) {
      const [, kept = "", secret = ""] = match;
      if (accepts && !accepts(secret)) continue;
      const start = match.index + kept.length;
      found.push({ start, end: start + secret.length, group: null });
    }
  }
}
