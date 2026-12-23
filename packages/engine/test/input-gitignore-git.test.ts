// R12: la misma batería contra `git check-ignore`, con casos fijos y con reglas y rutas generadas.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import * as fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createIgnoreWalker } from "../src/input/gitignore";
import { IGNORE_CASES } from "./gitignore-cases";

interface Scenario {
  rules: Record<string, string>;
  paths: string[];
}

let root = "";
let env: NodeJS.ProcessEnv = {};
let repos = 0;

beforeAll(() => {
  root = mkdtempSync(path.join(tmpdir(), "glosa-ignore-"));
  const empty = path.join(root, "vacio");
  writeFileSync(empty, "");
  // Nada de la configuración del usuario: ni la global, ni la del sistema, ni sus exclusiones.
  env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_"))),
    HOME: root,
    USERPROFILE: root,
    XDG_CONFIG_HOME: root,
    GIT_CONFIG_GLOBAL: empty,
    GIT_CONFIG_NOSYSTEM: "1",
  };
});

afterAll(() => rmSync(root, { recursive: true, force: true }));

/** Un solo repositorio y una sola llamada: cada escenario es una carpeta `sN`. */
function askGit(scenarios: Scenario[]): string[][] {
  repos += 1;
  const repo = path.join(root, `r${repos}`);
  mkdirSync(repo);
  execFileSync("git", ["init", "-q"], { cwd: repo, env });
  const queries: string[] = [];
  scenarios.forEach((scenario, i) => {
    for (const [dir, content] of Object.entries(scenario.rules)) {
      mkdirSync(path.join(repo, `s${i}`, dir), { recursive: true });
      writeFileSync(path.join(repo, `s${i}`, dir, ".gitignore"), content);
    }
    queries.push(...scenario.paths.map((file) => `s${i}/${file}`));
  });

  const config = ["-c", "core.ignorecase=false", "-c", "core.precomposeunicode=false"];
  const excludes = ["-c", `core.excludesFile=${env.GIT_CONFIG_GLOBAL}`];
  let output = "";
  try {
    output = execFileSync("git", [...config, ...excludes, "check-ignore", "--stdin", "-z"], {
      cwd: repo,
      env,
      input: queries.map((query) => `${query}\0`).join(""),
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    });
  } catch (error) {
    // Con estado 1, ninguna está ignorada.
    if ((error as { status?: number }).status !== 1) throw error;
  }
  const ignored = new Set(output.split("\0"));
  return scenarios.map((scenario, i) => scenario.paths.filter((f) => ignored.has(`s${i}/${f}`)));
}

async function askEngine({ rules, paths }: Scenario): Promise<string[]> {
  const walker = createIgnoreWalker(
    new Map(
      Object.entries(rules).map(([dir, content]) => {
        const bytes = Buffer.from(content);
        return [dir, async () => ({ bytes, cost: bytes.length })] as const;
      }),
    ),
  );
  const found: string[] = [];
  for (const file of paths) if (await walker.isIgnored(file)) found.push(file);
  return found;
}

async function expectSameAsGit(scenarios: Scenario[]) {
  const git = askGit(scenarios);
  for (const [i, scenario] of scenarios.entries()) {
    expect({ rules: scenario.rules, ignored: await askEngine(scenario) }).toEqual({
      rules: scenario.rules,
      ignored: git[i],
    });
  }
}

// Trozos que, juntos, tocan todas las reglas: comodines, clases, escapes, barras y bytes.
const PIECES = [
  ...["a", "b", "c", "ab", ".", "-", " ", "é", "1", "#", "!"],
  ...["/", "*", "**", "?", "**/", "/**"],
  ...["[ab]", "[!a]", "[^b]", "[a-c]", "[[:alpha:]]", "[[:digit:]]", "[", "]", "^", ":"],
  ...["\\", "\\*", "\\ ", "\\/"],
];
const NAMES = [
  "a",
  "b",
  "c",
  "ab",
  "abc",
  "a.b",
  "a b",
  "é",
  "1",
  "-",
  "[a]",
  "#",
  "!a",
  ".a",
  "Z",
];

const line = fc
  .tuple(
    fc.constantFrom("", "", "", "!", "/", "!/"),
    fc.array(fc.constantFrom(...PIECES), { minLength: 1, maxLength: 7 }),
    fc.constantFrom("", "", "", "/", " "),
  )
  .map(([head, pieces, tail]) => head + pieces.join("") + tail);
const file = fc.array(line, { minLength: 1, maxLength: 5 }).map((lines) => `${lines.join("\n")}\n`);
const filePath = fc
  .array(fc.constantFrom(...NAMES), { minLength: 1, maxLength: 4 })
  .map((parts) => parts.join("/"));
const scenario: fc.Arbitrary<Scenario> = fc
  .record({
    rules: fc.oneof(
      fc.record({ "": file }),
      fc.record({ "": file, a: file }),
      fc.record({ "": file, a: file, "a/b": file }),
    ),
    paths: fc.uniqueArray(filePath, { minLength: 1, maxLength: 25 }),
  })
  // Las carpetas con `.gitignore` existen en disco: preguntar por ellas como archivo no vale.
  .map(({ rules, paths }) => ({
    rules,
    paths: paths.filter((p) => !Object.keys(rules).some((dir) => `${dir}/`.startsWith(`${p}/`))),
  }));

describe("R12: gitignore frente a git check-ignore", () => {
  it("coincide en los casos fijos", async () => {
    const scenarios = IGNORE_CASES.map(({ rules, ignored, kept }) => ({
      rules,
      // En Windows, Git no admite `*` en un nombre que le llega por la entrada.
      paths: [...ignored, ...kept].filter((p) => process.platform !== "win32" || !p.includes("*")),
    }));
    await expectSameAsGit(scenarios);
    for (const [i, expected] of IGNORE_CASES.entries()) {
      const paths = new Set(scenarios[i]?.paths);
      expect((await askEngine(scenarios[i] as Scenario)).sort()).toEqual(
        expected.ignored.filter((p) => paths.has(p)).sort(),
      );
    }
  });

  it("coincide con reglas y rutas generadas", { timeout: 60_000 }, async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(scenario, { minLength: 100, maxLength: 100 }), expectSameAsGit),
      // Sin reducir: cada intento sería otro `git`, y el fallo ya dice qué escenario es.
      { numRuns: 15, endOnFailure: true },
    );
  });
});
