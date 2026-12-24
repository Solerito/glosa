// El host de las pruebas de resaltado: las consultas son las que escribe `scripts/copy-grammars.mjs`,
// las mismas que sirve la web.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { GrammarHost, HighlightHost, ParseRequest } from "../src";
import { nodeHost } from "./node-host";

const script = fileURLToPath(new URL("../../../scripts/copy-grammars.mjs", import.meta.url));

function readQueries(): Map<string, string> {
  const target = mkdtempSync(path.join(tmpdir(), "glosa-scm-"));
  try {
    execFileSync(process.execPath, [script, target], { stdio: "pipe" });
    const ids = ["typescript", "tsx", "javascript", "python", "csharp"];
    return new Map(ids.map((id) => [id, readFileSync(path.join(target, `${id}.scm`), "utf8")]));
  } finally {
    rmSync(target, { recursive: true, force: true });
  }
}

export const queries = readQueries();

export const highlightHost: GrammarHost & HighlightHost = {
  ...nodeHost,
  loadHighlights: async (id) => {
    const text = queries.get(id);
    if (text === undefined) throw new Error(`no hay consulta para ${id}`);
    return text;
  },
};

export function highlightRequest(
  grammar: string,
  source: string,
  extra: Partial<ParseRequest & { maxTokens: number }> = {},
): ParseRequest & { maxTokens: number } {
  return {
    source,
    grammar,
    timeLimitMs: 60_000,
    signal: { aborted: false },
    now: () => 0,
    maxTokens: 10_000_000,
    ...extra,
  };
}
