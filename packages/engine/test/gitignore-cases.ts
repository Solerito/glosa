// Casos de `.gitignore` con su resultado. La prueba unitaria los pasa por el motor y la de Git,
// por `git check-ignore`: así lo esperado no es una opinión.

export interface IgnoreCase {
  name: string;
  /** Contenido de cada `.gitignore`, por carpeta; `""` es la raíz. */
  rules: Record<string, string>;
  ignored: string[];
  kept: string[];
}

export const IGNORE_CASES: IgnoreCase[] = [
  {
    name: "comodín sin barra, a cualquier altura",
    rules: { "": "*.log\n" },
    ignored: ["a.log", "x/y/a.log", ".log", "d.log/dentro.txt"],
    kept: ["a.logs", "log", "a.log2/x"],
  },
  {
    name: "barra inicial: solo en la carpeta del archivo",
    rules: { "": "/raiz.txt\n" },
    ignored: ["raiz.txt"],
    kept: ["a/raiz.txt"],
  },
  {
    name: "barra en medio: relativa a la carpeta del archivo",
    rules: { "": "a/b\n" },
    ignored: ["a/b", "a/b/c"],
    kept: ["x/a/b", "a/bc"],
  },
  {
    name: "barra final: solo carpetas",
    rules: { "": "build/\n" },
    ignored: ["build/x", "a/build/x"],
    kept: ["build", "a/build"],
  },
  {
    name: "`**/` al principio",
    rules: { "": "**/foo\n" },
    ignored: ["foo", "a/foo", "a/b/foo", "a/foo/x"],
    kept: ["afoo", "a/foob"],
  },
  {
    name: "`/**` al final",
    rules: { "": "a/**\n" },
    ignored: ["a/x", "a/y/z"],
    kept: ["a", "b/a/x"],
  },
  {
    name: "`/**/` en medio: cero o más carpetas",
    rules: { "": "a/**/b\n" },
    ignored: ["a/b", "a/x/b", "a/x/y/b"],
    kept: ["ab", "a/xb", "x/a/b"],
  },
  {
    name: "`**` pegado a un nombre no cruza carpetas",
    rules: { "": "x/a**b\n" },
    ignored: ["x/ab", "x/azzb"],
    kept: ["x/a/b", "x/a/z/b"],
  },
  {
    name: "`**` detrás de un nombre es un asterisco corriente, aunque lo siga una barra",
    rules: { "": "a**/b\n" },
    ignored: ["a/b", "ax/b"],
    kept: ["ax/y/b", "xa/b"],
  },
  {
    name: "un asterisco no cruza carpetas",
    rules: { "": "src/*.js\n" },
    ignored: ["src/a.js"],
    kept: ["src/a/b.js", "x/src/a.js"],
  },
  {
    name: "negación: gana la última regla que case",
    rules: { "": "*.log\n!si.log\nno/si.log\n" },
    ignored: ["a.log", "no/si.log"],
    kept: ["si.log", "a/si.log"],
  },
  {
    name: "no se rescata nada de una carpeta ignorada",
    rules: { "": "dir/\n!dir/si\n" },
    ignored: ["dir/si", "dir/no"],
    kept: ["si"],
  },
  {
    name: "se rescata si lo ignorado es el contenido y no la carpeta",
    rules: { "": "dir/*\n!dir/si\n" },
    ignored: ["dir/no"],
    kept: ["dir/si"],
  },
  {
    name: "lista de permitidos",
    rules: { "": "*\n!*/\n!*.ts\n" },
    ignored: ["a.js", "a/b.js"],
    kept: ["a.ts", "a/b/c.ts"],
  },
  {
    name: "clases y negadas",
    rules: { "": "[a-c].ts\nx[!0-9]\ny[^a]\n[]z]\n[a-]q\n" },
    ignored: ["a.ts", "c.ts", "xa", "yb", "]", "z", "-q", "aq"],
    kept: ["d.ts", "x1", "ya", "w", "bq"],
  },
  {
    name: "clases POSIX",
    rules: { "": "[[:digit:]].txt\n[[:upper:][:space:]]u\n[[:x\n" },
    ignored: ["1.txt", "Au", " u"],
    kept: ["a.txt", "au"],
  },
  {
    name: "clase sin cerrar: la regla no vale",
    rules: { "": "[abc\n[[:nada:]]\n" },
    ignored: [],
    kept: ["a", "[abc", "abc"],
  },
  {
    name: "escapes, comentarios y espacios finales",
    rules: { "": "# nada\n\\#hash\n\\!exclamacion\ncola   \nhueco\\ \n\\*literal\n" },
    ignored: ["#hash", "!exclamacion", "cola", "hueco ", "*literal"],
    kept: ["nada", "# nada", "hueco", "xliteral"],
  },
  {
    name: "distingue mayúsculas",
    rules: { "": "Foo\n*.Txt\n" },
    ignored: ["Foo", "a.Txt"],
    kept: ["foo", "a.txt"],
  },
  {
    name: "compara bytes: `?` no alcanza una letra con tilde",
    rules: { "": "?.ts\n??.js\naño*\n" },
    ignored: ["a.ts", "é.js", "año.txt"],
    kept: ["é.ts"],
  },
  {
    name: "BOM y CRLF",
    rules: { "": "\ufeffuno\r\ndos/\r\n\r\n" },
    ignored: ["uno", "dos/x"],
    kept: ["dos"],
  },
  {
    name: "sin salto final y líneas vacías o sin patrón",
    rules: { "": "\n!\n/\nultimo" },
    ignored: ["ultimo"],
    kept: ["a", "!"],
  },
  {
    name: "anidados: manda el más profundo y sus reglas son relativas",
    rules: { "": "*.log\nfuera\n", sub: "!si.log\n/solo\notro/x\n" },
    ignored: ["a.log", "sub/no.log", "sub/fuera", "sub/solo", "sub/otro/x"],
    kept: ["sub/si.log", "sub/a/si.log", "sub/a/solo", "solo", "otro/x"],
  },
  {
    name: "el `.gitignore` de una carpeta ignorada no se lee",
    rules: { "": "tmp/\n", tmp: "!si\n" },
    ignored: ["tmp/si"],
    kept: ["si"],
  },
];
