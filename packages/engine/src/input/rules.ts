// Qué se sabe de un archivo por su nombre. Son listas: añadir un caso no toca la lógica.
import type { FileRole, SkipReason } from "../model/project";

const DEPENDENCY_FOLDERS = ["node_modules", "bower_components", ".venv", "venv", "site-packages"];
const GENERATED_FOLDERS = [
  ...[".git", ".hg", ".svn", ".next", ".turbo", ".vercel", ".vs"],
  ...["__pycache__", ".tox", ".mypy_cache", ".pytest_cache", ".ruff_cache", "__MACOSX"],
];
const OMITTED = new Map<string, SkipReason>([
  ...DEPENDENCY_FOLDERS.map((name) => [name, "dependency"] as const),
  ...GENERATED_FOLDERS.map((name) => [name, "generated"] as const),
]);

/** Para que la web no recorra `node_modules`. `null`: hay que mirarla. */
export function omittedFolderReason(folderName: string): SkipReason | null {
  return OMITTED.get(folderName) ?? null;
}

/** Se ven, pero se saltan como generadas. */
export const OUTPUT_FOLDERS = new Set(["dist", "coverage", "obj"]);
/** Pueden tener código de verdad: solo se saltan si la raíz no tiene `.gitignore` que decida. */
export const AMBIGUOUS_OUTPUT_FOLDERS = new Set(["bin", "build", "out"]);

// Los patrones de nombre van en minúsculas: se comparan sin distinguirlas.
export const SECRET_NAMES = [
  ...[".env", ".env.*", ".npmrc", ".netrc", ".pypirc", "id_rsa", "id_ed25519"],
  ...["*.pem", "*.key", "*.p12", "*.pfx"],
];
/** Ejemplos sin valores: no son secretos. */
export const ENV_EXAMPLES = [".env.example", ".env.sample", ".env.template"];

const LOCK_FILES = [
  ...["pnpm-lock.yaml", "package-lock.json", "npm-shrinkwrap.json", "yarn.lock", "bun.lock"],
  ...["bun.lockb", "poetry.lock", "pipfile.lock", "uv.lock", "pdm.lock", "packages.lock.json"],
];
export const GENERATED_NAMES = [
  ...LOCK_FILES,
  ...["*.min.js", "*.min.css", "*.map", "*.g.cs", "*.designer.cs", "*.generated.cs", "*_pb2.py"],
];

export const BINARY_EXTENSIONS = new Set([
  // Imágenes
  ...["png", "jpg", "jpeg", "gif", "webp", "avif", "bmp", "ico", "icns", "tif", "tiff", "psd"],
  // Fuentes, audio y vídeo
  ...["woff", "woff2", "ttf", "otf", "eot"],
  ...["mp3", "wav", "ogg", "flac", "m4a", "mp4", "mov", "avi", "mkv", "webm"],
  // Comprimidos
  ...["zip", "gz", "tgz", "bz2", "xz", "7z", "rar", "tar", "zst", "br"],
  ...["jar", "war", "ear", "nupkg", "whl"],
  // Ejecutables, bibliotecas e imágenes de disco
  ...["exe", "dll", "so", "dylib", "a", "o", "obj", "lib", "bin", "class", "pyc", "pyo", "pyd"],
  ...["wasm", "node", "pdb", "msi", "apk", "ipa", "dmg", "iso", "img", "lockb", "keystore", "jks"],
  // Documentos y datos
  ...["pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "db", "sqlite", "sqlite3", "parquet"],
]);

export const MANIFEST_NAMES = [
  ...["package.json", "pnpm-workspace.yaml", "pyproject.toml", "requirements*.txt", "setup.cfg"],
  ...["pipfile", "*.csproj", "*.sln", "*.slnx", "packages.config", "global.json"],
  ...["directory.build.props", "directory.packages.props"],
  ...LOCK_FILES,
];

/** Los papeles de lo que no es código, en el orden en que se prueban tras los manifiestos. */
export const OTHER_ROLES: [FileRole, string[]][] = [
  ["schema", ["*.prisma", "*.sql"]],
  ["doc", ["*.md", "license*"]],
  [
    "config",
    [
      ...["tsconfig*.json", "jsconfig*.json", "dockerfile", "dockerfile.*", ".dockerignore"],
      ...["docker-compose*.yml", "docker-compose*.yaml", "compose.yml", "compose.yaml"],
      ...["compose.*.yml", "compose.*.yaml", ".gitignore", ".gitattributes", ".editorconfig"],
      ...ENV_EXAMPLES,
    ],
  ],
];

export const TEST_FOLDERS = new Set(["test", "tests", "__tests__", "spec", "e2e"]);
/**
 * Los proyectos de pruebas de .NET: `Tienda.Tests/`, `Tienda.ContractTests/`. Con la `T` mayúscula,
 * o `.test` y `.tests` enteros: `Acme.Contest/` no lo es.
 */
export const TEST_FOLDER_SUFFIX = /\.(?:[A-Za-z0-9]*Tests?|tests?)$/;
/** Estos sí distinguen mayúsculas: `latest.ts` no es una prueba y `FooTest.cs`, sí. */
export const TEST_NAMES = [
  ...["*.test.*", "*.spec.*", "test_*", "*_test.*", "*Test.*", "*Tests.*", "conftest.py"],
];

/** Un nombre contra un patrón en el que `*` es cualquier texto. */
export function matchesName(name: string, pattern: string): boolean {
  const parts = pattern.split("*");
  if (parts.length === 1) return name === pattern;
  const first = parts[0] ?? "";
  const last = parts.at(-1) ?? "";
  if (!name.startsWith(first) || !name.endsWith(last)) return false;
  let at = first.length;
  for (const part of parts.slice(1, -1)) {
    const found = name.indexOf(part, at);
    if (found < 0) return false;
    at = found + part.length;
  }
  return at <= name.length - last.length;
}
