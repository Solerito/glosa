import { execFileSync, spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Language, Parser, Query } from "web-tree-sitter";
import { FIXTURES, readFixture } from "./node-host";

const SCRIPT = fileURLToPath(new URL("../../../scripts/copy-grammars.mjs", import.meta.url));
const temp = mkdtempSync(path.join(tmpdir(), "glosa-grammars-"));
const target = path.join(temp, "grammars");
// Vitest hereda el `NODE_PATH` que pone pnpm; sin él, el script resuelve como en una terminal.
const env = { ...process.env, NODE_PATH: "" };
const run = () => execFileSync(process.execPath, [SCRIPT, "grammars"], { cwd: temp, env });
const read = (file: string) => readFileSync(path.join(target, file));

beforeAll(async () => {
  run();
  await Parser.init({ wasmBinary: read("runtime.wasm") });
});

afterAll(() => {
  rmSync(temp, { recursive: true, force: true });
});

describe("scripts/copy-grammars.mjs", () => {
  it("copia el runtime, las gramáticas y el resaltado, y se puede repetir", () => {
    run();
    const names = FIXTURES.flatMap(([id]) => [`${id}.wasm`, `${id}.scm`]);
    expect(readdirSync(target).sort()).toEqual(["LICENSES.txt", "runtime.wasm", ...names].sort());
  });

  it("junta las licencias de los paquetes que se copian", () => {
    const licenses = read("LICENSES.txt").toString("utf8");
    for (const name of [
      "web-tree-sitter",
      "tree-sitter-typescript",
      "tree-sitter-javascript",
      "tree-sitter-python",
      "tree-sitter-c-sharp",
    ]) {
      expect(licenses).toContain(`== ${name} `);
    }
    expect(licenses).toContain("Permission is hereby granted");
  });

  it.each(FIXTURES)("el resaltado de %s compila y marca el ejemplo", async (id, file) => {
    const language = await Language.load(read(`${id}.wasm`));
    const query = new Query(language, read(`${id}.scm`).toString("utf8"));
    const parser = new Parser().setLanguage(language);
    const tree = parser.parse(readFixture(file));
    try {
      if (!tree) throw new Error("sin árbol");
      const captures = query.captures(tree.rootNode).map((capture) => capture.name);
      expect(captures).toContain("keyword");
      // TypeScript junta consultas: cada parte tiene que aportar las suyas.
      if (id === "typescript" || id === "tsx") {
        expect(captures).toEqual(expect.arrayContaining(["type", "function.method"]));
      }
      if (id === "tsx") expect(captures).toContain("tag");
    } finally {
      tree?.delete();
      parser.delete();
      query.delete();
    }
  });

  it.each([
    ["vacío", "", "La carpeta de destino está vacía"],
    ["un archivo", "ocupado", "No se han podido escribir las gramáticas"],
  ])("falla sin copiar ni sugerir instalar si el destino es %s", (_case, destination, message) => {
    const cwd = mkdtempSync(path.join(temp, "destino-"));
    writeFileSync(path.join(cwd, "ocupado"), "");

    const result = spawnSync(process.execPath, [SCRIPT, destination], {
      cwd,
      env,
      encoding: "utf8",
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(message);
    expect(result.stderr).not.toContain("pnpm install");
    expect(readdirSync(cwd)).toEqual(["ocupado"]);
  });

  it("falla con un mensaje claro si no encuentra los paquetes", () => {
    const fakeRoot = path.join(temp, "vacio");
    mkdirSync(path.join(fakeRoot, "scripts"), { recursive: true });
    const script = path.join(fakeRoot, "scripts", "copy-grammars.mjs");
    copyFileSync(SCRIPT, script);

    const result = spawnSync(process.execPath, [script], { cwd: temp, env, encoding: "utf8" });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("No se han podido copiar las gramáticas");
    expect(result.stderr).toContain("web-tree-sitter");
    expect(readdirSync(fakeRoot)).toEqual(["scripts"]);
  });
});
