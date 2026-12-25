// Qué es cada archivo y por qué se salta: R9 a R11, R13 y R14.
import { describe, expect, it } from "vitest";
import { omittedFolderReason } from "../src/input/rules";
import { decisions, folderInput, LANGUAGES, MB, open, source, zipInput } from "./input-helpers";

/** `[ruta, papel, lenguaje, decisión]`; todos pesan poco. */
type Row = [string, string, string | null, string];

const TABLE: Row[] = [
  // Código
  ["src/a.ts", "source", "typescript", "include"],
  ["src/B.TSX", "source", "typescript", "include"],
  ["a.py", "source", "python", "include"],
  ["a.cs", "source", "csharp", "include"],
  // Manifiestos
  ["package.json", "manifest", null, "include"],
  ["sub/pyproject.toml", "manifest", null, "include"],
  ["requirements.txt", "manifest", null, "include"],
  ["requirements-dev.txt", "manifest", null, "include"],
  ["App.csproj", "manifest", null, "include"],
  ["App.sln", "manifest", null, "include"],
  ["pnpm-lock.yaml", "manifest", null, "generated"],
  ["package-lock.json", "manifest", null, "generated"],
  ["yarn.lock", "manifest", null, "generated"],
  ["poetry.lock", "manifest", null, "generated"],
  // Esquemas, documentación y configuración
  ["prisma/schema.prisma", "schema", null, "include"],
  ["db/init.sql", "schema", null, "include"],
  ["README.md", "doc", null, "include"],
  ["license", "doc", null, "include"],
  ["LICENSE.txt", "doc", null, "include"],
  ["tsconfig.base.json", "config", null, "include"],
  ["Dockerfile", "config", null, "include"],
  ["docker-compose.yml", "config", null, "include"],
  ["compose.yaml", "config", null, "include"],
  [".env.example", "config", null, "include"],
  [".env.sample", "config", null, "include"],
  [".env.template", "config", null, "include"],
  // Secretos
  [".env", "other", null, "secret-file!"],
  [".env.local", "other", null, "secret-file!"],
  ["api/.ENV.production", "other", null, "secret-file!"],
  [".npmrc", "other", null, "secret-file!"],
  [".netrc", "other", null, "secret-file!"],
  [".pypirc", "other", null, "secret-file!"],
  ["id_rsa", "other", null, "secret-file!"],
  ["id_ed25519", "other", null, "secret-file!"],
  ["cert.pem", "other", null, "secret-file!"],
  ["cert.KEY", "other", null, "secret-file!"],
  ["a.p12", "other", null, "secret-file!"],
  ["a.pfx", "other", null, "secret-file!"],
  // Generados
  ["a.min.js", "source", "javascript", "generated"],
  ["a.min.css", "other", null, "generated!"],
  ["a.js.map", "other", null, "generated!"],
  ["Api.g.cs", "source", "csharp", "generated"],
  ["Form.Designer.cs", "source", "csharp", "generated"],
  ["Client.Generated.cs", "source", "csharp", "generated"],
  ["a_pb2.py", "source", "python", "generated"],
  ["dist/a.ts", "source", "typescript", "generated"],
  ["a/coverage/a.js", "source", "javascript", "generated"],
  ["obj/Debug/a.cs", "source", "csharp", "generated"],
  ["dist/nota.txt", "other", null, "generated!"],
  ["bin/cli.js", "source", "javascript", "generated"],
  ["a/build/a.ts", "source", "typescript", "generated"],
  ["out/a.ts", "source", "typescript", "generated"],
  ["src/distance.ts", "source", "typescript", "include"],
  ["src/build", "other", null, "unsupported!"],
  // Binarios y lo demás
  ["logo.png", "other", null, "binary!"],
  ["foto.JPEG", "other", null, "binary!"],
  ["a.woff2", "other", null, "binary!"],
  ["dentro.zip", "other", null, "binary!"],
  ["app.exe", "other", null, "binary!"],
  ["data.json", "other", null, "unsupported!"],
  ["id_rsa.pub", "other", null, "unsupported!"],
  ["__proto__", "other", null, "unsupported!"],
  ["constructor", "other", null, "unsupported!"],
];

describe("R9, R11, R13, R14: clasificación", () => {
  it("da a cada ruta su papel, su lenguaje y su decisión", async () => {
    const project = await open(folderInput(Object.fromEntries(TABLE.map(([p]) => [p, "x"]))));
    const found = new Map(project.inventory.files.map((file) => [file.path, file]));
    const decided = decisions(project.inventory.files);
    expect(TABLE.map(([p]) => [p, found.get(p)?.role, found.get(p)?.language, decided[p]])).toEqual(
      TABLE,
    );
    expect(project.inventory.files).toHaveLength(TABLE.length);
  });

  it.each([
    ...["test/a.ts", "tests/a.py", "a/__tests__/a.js", "spec/a.ts", "e2e/a.ts", "Tests/A.cs"],
    ...["a.test.ts", "a.spec.tsx", "test_a.py", "a_test.py", "FooTest.cs", "FooTests.cs"],
    "conftest.py",
    ...["A.Tests/a.cs", "A.Test/a.cs", "A.UnitTests/a.cs", "A.ContractTests/a.cs"],
    ...["A.SmokeTests/a.cs", "A.E2ETest/a.cs", "a.tests/a.cs", "a.test/a.cs"],
  ])("%s es de prueba", async (path) => {
    const project = await open(folderInput({ [path]: "x" }));
    expect(project.inventory.files[0]?.isTest).toBe(true);
  });

  it.each([
    ...["src/a.ts", "latest.ts", "contest.py", "testing/a.ts", "attest/a.ts", "test.ts"],
    "specs/a.ts",
    ...["Acme.Contest/a.cs", "Acme.Testing/a.cs", "Acme.latest/a.cs", "Acme.Latest/a.cs"],
    ...["acme.contest/a.cs", "Tests.Acme/a.cs"],
  ])("%s no es de prueba", async (path) => {
    const project = await open(folderInput({ [path]: "x" }));
    expect(project.inventory.files[0]?.isTest).toBe(false);
  });

  it("con `.gitignore` en la raíz, `bin`, `build` y `out` los decide él", async () => {
    const project = await open(
      folderInput({
        ".gitignore": "out/\n",
        "bin/cli.js": "x",
        "build/a.ts": "x",
        "out/a.ts": "x",
        "dist/a.ts": "x",
      }),
    );
    expect(decisions(project.inventory.files)).toEqual({
      ".gitignore": "include",
      "bin/cli.js": "include",
      "build/a.ts": "include",
      "dist/a.ts": "generated",
      "out/a.ts": "gitignore",
    });
  });

  it("un `.gitignore` que no está en la raíz no cuenta para `bin`", async () => {
    const project = await open(folderInput({ "a/.gitignore": "x", "bin/cli.js": "x" }));
    expect(decisions(project.inventory.files)["bin/cli.js"]).toBe("generated");
  });

  it("enseña el primer motivo y bloquea si algún otro no se puede cambiar", async () => {
    const project = await open(
      folderInput({
        ".gitignore": "*.pem\n*.png\n*.min.js\ngrande.ts\n*.txt\n",
        "a.pem": "x",
        "a.png": "x",
        "a.min.js": "x",
        "a.txt": "x",
        "grande.ts": source("x", MB + 1),
        "dist/grande.js": source("x", MB + 1),
        "justo.ts": source("x", MB),
        "grande.jpg": source("x", 2 * MB),
        "grande.dat": source("x", 2 * MB),
      }),
    );
    expect(decisions(project.inventory.files)).toMatchObject({
      "a.pem": "secret-file!",
      "a.png": "gitignore!",
      "a.min.js": "gitignore",
      "a.txt": "gitignore!",
      "grande.ts": "gitignore!",
      "dist/grande.js": "generated!",
      "justo.ts": "include",
      "grande.jpg": "binary!",
      "grande.dat": "too-large!",
    });
  });

  it("un enlace simbólico va antes que cualquier otro motivo", async () => {
    const project = await open(zipInput([{ name: ".env", data: "a.ts", mode: 0o120777 }]));
    expect(decisions(project.inventory.files)).toEqual({ ".env": "unsafe-path!" });
  });

  it("los lenguajes disponibles son un dato", async () => {
    const input = folderInput({ "main.go": "x" });
    const without = await open(input);
    expect(decisions(without.inventory.files)).toEqual({ "main.go": "unsupported!" });

    const languages = [...LANGUAGES, { id: "go", extensions: ["go"] }];
    const project = await open(input, languages);
    expect(project.inventory.files[0]).toMatchObject({ role: "source", language: "go" });
    expect(decisions(project.inventory.files)).toEqual({ "main.go": "include" });
  });
});

describe("R10: carpetas que no se recorren", () => {
  it.each([
    ...["node_modules", "bower_components", ".venv", "venv", "site-packages"].map(
      (name) => [name, "dependency"] as const,
    ),
    ...[
      ...[".git", ".hg", ".svn", ".next", ".turbo", ".vercel", ".vs", "__pycache__", ".tox"],
      ...[".mypy_cache", ".pytest_cache", ".ruff_cache", "__MACOSX"],
    ].map((name) => [name, "generated"] as const),
  ])("%s es %s", (name, reason) => {
    expect(omittedFolderReason(name)).toBe(reason);
  });

  it.each(["src", "dist", "bin", "Node_Modules", "", "__proto__", "constructor", "toString"])(
    "%j se mira",
    (name) => {
      expect(omittedFolderReason(name)).toBeNull();
    },
  );

  it("salen una vez, la de más fuera, y sus archivos no entran", async () => {
    const project = await open(
      zipInput([
        { name: "src/a.ts" },
        { name: "node_modules/x/index.js" },
        { name: "node_modules/x/node_modules/y.js" },
        { name: "a/.git/HEAD" },
        { name: "b/venv/" },
        { name: "venv" },
      ]),
    );
    expect(project.inventory.files.map((file) => file.path)).toEqual(["src/a.ts", "venv"]);
    expect(project.inventory.omittedFolders).toEqual([
      { path: "a/.git", reason: "generated" },
      { path: "b/venv", reason: "dependency" },
      { path: "node_modules", reason: "dependency" },
    ]);
  });

  it("junta las que dice la web con las que encuentra, y descarta las inseguras", async () => {
    const project = await open(
      folderInput({ "node_modules/a.js": "x", "a.ts": "x" }, [
        { path: "node_modules", reason: "dependency" },
        { path: ".git", reason: "generated" },
        { path: "../fuera", reason: "dependency" },
      ]),
    );
    expect(project.inventory.omittedFolders).toEqual([
      { path: ".git", reason: "generated" },
      { path: "node_modules", reason: "dependency" },
    ]);
    expect(project.inventory.diagnostics).toEqual([
      expect.objectContaining({ code: "unsafe-path", params: { path: "../fuera" }, at: null }),
    ]);
  });
});
