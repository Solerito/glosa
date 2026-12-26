// R1, R3, R4, R5, R7, R9 y R13 de la 3.6: lo que vale un nombre de clave, escrito como sea. Lo
// marcado con «…» se tiene que tapar.
import { describe, it } from "vitest";
import { expectKept, expectMasked } from "./secrets-helpers";

describe("R1: listas, objetos, ramas, funciones y trozos en Python", () => {
  it.each([
    ['PASSWORDS = ["«hunter»", "«letmein»"]', 2],
    ['passwords = ("«hunter2x»", "«letmein9»")', 2],
    ['api_keys = {"«k3y-one»", "«k3y-two»"}', 2],
    ['password = {"admin": "«hunter2!»", "guest": "«gu3st!!»"}', 2],
    ['password = dict(admin="«hunter2!»")', 1],
    ['password = set(["«hunter2!»"])', 1],
    ['password = "" if debug else "«s3cr3t-x»"', 1],
    ['password = "«d3v-pass»" if mode == "debug" else "«pr0d-pass»"', 2],
    ['password = "«d3v-pass»" if env.startswith("dev") else "«pr0d-pass»"', 2],
    ['password = lambda: "«hunter2!»"', 1],
    ['password = lambda user, tries=3: "«hunter2!»"', 1],
    ['password = "«hunt»" + "«er2!»"', 1],
    ['password = "«hunt»" "«er2!»"', 1],
    ['password = "".join(["«hun»", "«ter»", "«2!»"])', 1],
    ['password = (\n    "«hunt»"\n    "«er2!»"\n)', 1],
    ['password = (\n    "«hunt»" +  # parte\n    "«er2!»"\n)', 1],
    ['password = user_prefix + "«s3cr3t-x»"', 1],
    ['password = encrypt("«hunter2Zq»")', 1],
    ['password = bytes("«hunter2!»", "utf-8")', 1],
    ['password = x or "«hunter2!»"', 1],
    ['tokens = ["«a1b2c3d4»", "«e5f6g7h8»"]', 2],
    ['PASSWORDS = [\n    "«hunter»",  # admin\n    "«letmein»",\n]', 2],
    ['password, token = ["«hunter2!»", "«a1b2c3d4»"]', 2],
  ])("R1: %j", (marked, count) => {
    expectMasked(marked, count);
  });
});

describe("R1: listas, objetos, ramas, funciones y trozos en TypeScript y JavaScript", () => {
  it.each([
    ['const passwords = ["«hunter»", "«letmein»"];', 2],
    ['const PASSWORDS: string[] = ["«hunter»"];', 1],
    ['const passwords: Array<string> = ["«hunter»"];', 1],
    ['const password = { admin: "«hunter2!»" };', 1],
    ['const config = { password: ["«hunter2!»", "«gu3st!!»"] };', 2],
    ['const password = debug ? "«d3v-pass»" : "«pr0d-pass»";', 2],
    ['const password = mode === "debug" ? "«d3v-pass»" : "«pr0d-pass»";', 2],
    ['const password = a ? b ? "«one-1111»" : "«two-2222»" : "«six-6666»";', 3],
    ['const password = () => "«hunter2!»";', 1],
    ['const password = async () => { return "«hunter2!»"; };', 1],
    ['const password = function () { return "«hunter2!»"; };', 1],
    ['const password = "«hunt»" + "«er2!»";', 1],
    ['const password =\n  "«hunt»" +\n  "«er2!»";', 1],
    ['const password = "«hunt»"\n  + "«er2!»";', 1],
    ["const password = `«hunt»` + '«er2!»';", 1],
    ['const password = ["«hun»", "«ter»", "«2!»"].join("");', 1],
    ['const password = "«hunt»".concat("«er2!»");', 1],
    ['const password = new Set(["«hunter2!»"]);', 1],
    ['const password = Object.freeze(["«hunter2!»"] as const);', 1],
    ['const token: string[] = ["«a1b2c3d4»"];', 1],
    ['const token = { type: "password", value: "«hunter2!»" };', 1],
    ['export const apiKeys = {\n  prod: "«k3y-pr0d»",\n  dev: "«k3y-d3v0»",\n};', 2],
    ['const secret = Buffer.from("«s3cr3tk3y123»", "utf8");', 1],
    ['const token = jwt.sign(payload, "«s3cr3tk3y123»", { algorithm: "HS256" });', 1],
    ['<Login password={"«hunter2!»"} />', 1],
  ])("R1: %j", (marked, count) => {
    expectMasked(marked, count);
  });
});

describe("R1: las formas de C#", () => {
  it.each([
    ['var passwords = new[] { "«hunter»", "«letmein»" };', 2],
    ['var passwords = new List<string> { "«hunter»", "«letmein»" };', 2],
    ['var passwords = new string[] { "«hunter»" };', 1],
    ['string[] passwords = { "«hunter»", "«letmein»" };', 2],
    ['string[] passwords = ["«hunter»"];', 1],
    ['var password = debug ? "«d3v-pass»" : "«pr0d-pass»";', 2],
    ['Func<string> password = () => "«hunter2!»";', 1],
    ['var password = "«hunt»" + "«er2!»";', 1],
    ['var password = string.Join("", new[] { "«hun»", "«ter2!»" });', 1],
    ['var password = string.Concat("«hunt»", "«er2!»");', 1],
    ['public string Password => "«hunter2!»";', 1],
    ['var passwords = new Dictionary<string, string> { ["admin"] = "«hunter2!»" };', 1],
    ['var password = new Credential { Value = "«hunter2!»" };', 1],
    ['var password = mode switch { "dev" => "«d3v-pass»", _ => "«pr0d-pass»" };', 2],
    ['var password = @"«hunt»" + $@"«er2!»";', 1],
  ])("R1: %j", (marked, count) => {
    expectMasked(marked, count, [true]);
  });
});

describe("R1: comentarios entre medias y otras formas de asignar", () => {
  it.each([
    ['password = [\n  # el de siempre\n  "«hunter2!»",\n]', 1],
    ['password = [\n  // don\'t use\n  "«hunter2!»",\n]', 1],
    ['password = {\n  # el de la web:\n  "web": "«hunter2!»",\n}', 1],
    ['const passwords = [\n  // "«old-pass1»",\n  "«new-pass2»",\n];', 2],
    ['// const config = { password: {\n//   prod: "«hunter2!»",\n// } };', 1],
    ['passwords: List[str] = field(default_factory=lambda: ["«hunter2!»"])', 1],
    ['password += "«hunter2!»"', 1],
    // En una asignación múltiple no se sabe cuál es la clave y se tapan todas (R13).
    ['user, password = "«admin»", "«hunter2!»"', 2],
  ])("R1: %j", (marked, count) => {
    expectMasked(marked, count);
  });
});

describe("R1: lo que descodifica una clave escrita", () => {
  it.each([
    'const secret = Buffer.from("«aHVudGVyMjE=»", "base64").toString();',
    'const password = atob("«aHVudGVyMjE=»");',
    'secret_key = base64.b64decode(b"«aHVudGVyMjE=»")',
    'var secret = Convert.FromBase64String("«aHVudGVyMjE=»");',
  ])("R1: %j", (marked) => {
    expectMasked(marked, 1);
  });
});

describe("R3: contraseñas sin nombre donde se sabe que lo son", () => {
  it.each([
    'requests.get(url, auth=("admin", "«hunter2!»"))',
    'session.auth = ("admin", "«hunter2!»")',
    'auth = HTTPBasicAuth("admin", "«hunter2!»")',
    'r = get(url, auth=requests.auth.HTTPBasicAuth(user, "«hunter2!»"))',
    'var c = new NetworkCredential("admin", "«hunter2!»");',
    'var c = new System.Net.NetworkCredential(user, "«hunter2!»", "DOMAIN");',
    'const options = { auth: ["admin", "«hunter2!»"] };',
    'axios.get(url, { auth: ["admin", "«hunt»" + "«er2!»"] });',
  ])("R3: %j", (marked) => {
    expectMasked(marked, 1);
  });

  it.each([
    'auth=("admin", os.environ["PASS"])',
    'auth=("admin", password)',
    'auth = HTTPBasicAuth("admin", os.getenv("PASS"))',
    'new NetworkCredential("admin", secretFromVault)',
    'const options = { auth: ["jwt", "session", "basic"] };',
    'const options = { auth: ["admin", process.env.PASS] };',
    'oauth = ("admin", "hunter2!")',
  ])("R3: sin clave escrita o fuera de la lista, se queda %j", (text) => {
    expectKept(text);
  });
});

describe("R4: valores por defecto, decoradores, atributos, comentarios y ejemplos", () => {
  it.each([
    ['def f(passwords=["«hunter»"], token="«a1b2c3d4»"):', 2],
    ['@auth(passwords=["«hunter»"])', 1],
    ['@cached(password="«hunt»" + "«er2!»")', 1],
    ['[Auth(Passwords = new[] { "«hunter2!»" })]', 1],
    ['function f(password = ok ? "«d3v-pass»" : "«pr0d-pass»") {}', 2],
    ['// const passwords = ["«hunter»"];', 1],
    [' * const password = "«hunt»" + "«er2!»";', 1],
    [' * const passwords = [\n *   "«hunter»",\n *   "«letmein»",\n * ];', 2],
    ['# PASSWORDS = [\n#     "«hunter»",\n# ]', 1],
    ['/// <c>var password = "«hunt»" + "«er2!»";</c>', 1],
    ['>>> client = Client(password=["«hunter2!»"])', 1],
    ['El ejemplo usa `password = ["«hunter2!»"]` y ya.', 1],
  ])("R4: %j", (marked, count) => {
    expectMasked(marked, count);
  });
});

describe("R13: ante la duda, se tapa", () => {
  it.each([
    'const secrets = ["«letmein»"];',
    'const password = hash(input, "«p3pper-v4lue»");',
    'const password = prefix + "«_s4lt-x9»";',
    'const token = "«abcdEFGH»" ?? fallback;',
  ])("R13: %j", (marked) => {
    expectMasked(marked, 1);
  });
});

describe("R5: no se come el texto de alrededor", () => {
  it.each([
    "`password = '«hunter2!»'` y `fin`.",
    '`password = "«hunter2!»"` y `fin`.',
    '"password = \'«hunter2!»\'" y "fin".',
    "'password = \"«hunter2!»\"' y 'fin'.",
    "`password = '«hunter2!»'` y `token = '«a1b2c3d4»'` y `fin`.",
    'log(\'password="«hunter2!»"\', "other")',
    'log("password=\'«hunter2!»\'", "other")',
    "| `password = '«hunter2!»'` | `texto` |",
    '(password = "«hunter2!»")',
    'Usa password = "«hunter2!»"? Sí: siempre.',
    '| password = "«hunter2!»" | otra columna |',
    '<c>password = "«hunter2!»"</c>',
    'password = "«hunter2!»" if you want, and then stop.',
    "It's password = '«hunter2!»' here.",
    "`password=«hunter2!»` y `fin`.",
  ])("R5: %j", (marked) => {
    const count = marked.split("«").length - 1;
    expectMasked(marked, count);
  });

  it("R5: en JSON escapado se queda el resto", () => {
    expectMasked('{"body": "{\\"password\\": \\"«hunter2!»\\", \\"user\\": \\"ada\\"}"}', 1);
  });

  it.each([
    'log("password:" + user + "end");',
    'log("password: " + user.name + ", ok");',
    'log("`password:`" + " y `fin`");',
    "La clave va en `password:` y no en `user`.",
    '"Enter your password: " + retry',
  ])("R5: una cadena que solo nombra la clave no toca lo que sigue: %j", (text) => {
    expectKept(text);
  });
});

describe("R7 y R6: lo que no es una clave", () => {
  it.each([
    'password: { type: "password", label: "Contraseña", placeholder: "…", format: "password", name: "pwd" }',
    "password: { type: String, required: true }",
    'password: { type: String, required: [true, "Obligatorio"], select: false }',
    'password: { required: "Obligatorio", minLength: { value: 8, message: "Corta" } }',
    '"password": { "type": "string", "description": "Secreta", "minLength": 8 }',
    'password_fields = ["password", "confirm"]',
    'passwordFields = ["password", "confirm"]',
    'tokens = ["if", "else", "while"]',
    "tokens = {'root': [(r'[^\\\\S\\\\n]+', Text), (r'\\\\d+j?', Number, '#pop')]}",
    'const TOKENS = { plus: "PLUS", minus: "MINUS" };',
    'token = crypto.randomBytes(16).toString("base64")',
    'token = createHmac("aes-256-gcm", key)',
    'password = get_random_string(50, "abcdefghijklmnopqrstuvwxyz0123456789!@#$%^&*")',
    'password = models.CharField(max_length=128, db_column="user_pass_2")',
    'token: { type: String, ref: "Token2fa" },',
    "        self.token += nextchar",
    'token = createHash("sha256").update(x).digest("hex")',
    'password = request.form["password"]',
    'password: z.string().min(8, "too_short")',
    'const token = localStorage.getItem("auth_token_v2");',
    'const password = document.getElementById("password-input-1").value;',
    'const token = searchParams.get("token2fa");',
    'token = request.headers.get("X-Auth-Token-V2")',
    'password = load(path, encoding="utf-8-sig")',
    'theme={{ token: { colorPrimary: "#1677ff", fontFamily: "Inter", borderRadius: 2 } }}',
    "secrets: inherit",
    "max_tokens: 4096",
    'const max_tokens = "4096";',
    'case "token": return "keyword1";',
    'if not token:\n    logger.warning("auth_v2_missing")',
    "const password = process.env.DB_PASSWORD ?? null;",
    'const passwords = ["<tu-clave>", "changeme"];',
    'const password = { es: process.env.A, en: "" };',
    'const secret = "user:" + user.id;',
    'const token = prefix + "_token";',
    'password = "x" if mode == "debug" else "y"',
    'type Token = "access" | "refresh";',
    'type Props = { token: ("access" | "refresh") };',
    'interface A { password: "text" | "masked" }',
    'const token: Array<"access" | "refresh"> = [];',
    'def f(token: Literal["access", "refresh"]):',
    'password: str = prompt("Password:")',
    'token => api.get("v1-users-abc")',
    'auth.password(value) === "hunter2!"',
  ])("R7: %j", (text) => {
    expectKept(text);
  });

  it("R7: de un objeto con `type` se tapa solo el valor", () => {
    expectMasked('password: { type: "password", default: "«hunter2!»" }', 1);
  });
});

describe("casos límite de la 3.6", () => {
  it('la rama con texto de `password = "" if debug else "…"`', () => {
    expectMasked('password = "" if debug else "«hunter2!»"', 1);
  });

  it("R1 y R11: una lista de 10.000 textos se tapa entera", () => {
    const items = Array.from({ length: 10_000 }, (_, i) => `    "«k3y-${i}x»",`).join("\n");
    expectMasked(`PASSWORDS = [\n${items}\n]`, 10_000, [false]);
  });

  it.each([
    ['password = "abc123\nnext = "abc123"', 'password = "abc123\nnext = "abc123"'],
    [
      'password = [\n    "abc123\n]\nname = "abc123"',
      'password = [\n    "abc123\n]\nname = "abc123"',
    ],
  ])("una cadena sin cerrar no se come las líneas siguientes: %j", (text) => {
    expectKept(text);
  });

  it.each([
    'password = [\nname = "abc123"\nother = ["x1y2z3w4"]',
    'password = (\nname = "abc123"',
    'password = {\n"abc123"\n',
    'password = foo(\nname = "abc123"',
  ])("un corchete o paréntesis sin cerrar no tapa las líneas siguientes: %j", (text) => {
    expectKept(text);
  });

  it("y lo de su línea se sigue tapando", () => {
    expectMasked('password = ["«hunter2!»",\nname = "abc123"', 1);
  });

  it("un valor anidado muy hondo termina y no tapa de más", () => {
    expectKept(`password = ${"[".repeat(200)}x${"]".repeat(200)}\nname = "abc123"`);
  });
});
