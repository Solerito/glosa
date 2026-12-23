/** Agregados de un trabajo. Función pura sobre lo que ha anotado el supervisor. */
import type { GrammarName, InputFile } from "./files";
import type { FileResult } from "./protocol";

export type SkipReason =
  | "unsupported"
  | "too-large"
  | "too-many-files"
  | "timeout"
  | "crashed"
  | "runtime-crashed"
  | "worker-error"
  | "grammar-failed"
  | "read-error"
  | "failed"
  | "total-time";

export type FatalCode = "worker-start" | "runtime-load" | "load-timeout";

export type Outcome =
  Extract<FileResult, { status: "parsed" }> | { status: "skipped"; reason: SkipReason };

export interface Entry {
  input: InputFile;
  grammar: GrammarName | undefined;
  outcome: Outcome | undefined;
}

export interface GrammarStats {
  files: number;
  bytes: number;
  readMs: number;
  parseMs: number;
  walkMs: number;
  slowest: { path: string; ms: number; bytes: number };
}

export interface JobReport {
  status: "done" | "cancelled" | "failed";
  error: FatalCode | null;
  /** Se cortó por el tiempo total: el resultado es parcial. */
  truncated: boolean;
  files: number;
  analyzed: number;
  /** Bytes de los archivos analizados. */
  bytes: number;
  totalMs: number;
  /** `null` si el worker ya estaba arrancado. */
  workerStartMs: number | null;
  loadMs: Partial<Record<GrammarName, number>>;
  readMs: number;
  parseMs: number;
  walkMs: number;
  nodes: number;
  filesWithErrors: number;
  errorNodes: number;
  filesPerSecond: number;
  megabytesPerSecond: number;
  grammars: Partial<Record<GrammarName, GrammarStats>>;
  skipped: Partial<Record<SkipReason, number>>;
  diagnostics: { path: string; reason: SkipReason }[];
  restarts: number;
}

type Totals = Pick<
  JobReport,
  "status" | "error" | "truncated" | "totalMs" | "workerStartMs" | "loadMs" | "restarts"
>;

export function buildReport(entries: readonly Entry[], totals: Totals): JobReport {
  const report: JobReport = {
    ...totals,
    files: entries.length,
    analyzed: 0,
    bytes: 0,
    readMs: 0,
    parseMs: 0,
    walkMs: 0,
    nodes: 0,
    filesWithErrors: 0,
    errorNodes: 0,
    filesPerSecond: 0,
    megabytesPerSecond: 0,
    grammars: {},
    skipped: {},
    diagnostics: [],
  };

  for (const { input, grammar, outcome } of entries) {
    if (!outcome) continue;
    if (outcome.status === "skipped") {
      report.skipped[outcome.reason] = (report.skipped[outcome.reason] ?? 0) + 1;
      report.diagnostics.push({ path: input.path, reason: outcome.reason });
      continue;
    }
    if (!grammar) continue;
    const { readMs, parseMs, walkMs } = outcome;
    report.analyzed += 1;
    report.bytes += input.size;
    report.readMs += readMs;
    report.parseMs += parseMs;
    report.walkMs += walkMs;
    report.nodes += outcome.nodes;
    report.errorNodes += outcome.errorNodes;
    if (outcome.errorNodes > 0) report.filesWithErrors += 1;

    const ms = parseMs + walkMs;
    const slowest = { path: input.path, ms, bytes: input.size };
    let stats = report.grammars[grammar];
    if (!stats) {
      stats = { files: 0, bytes: 0, readMs: 0, parseMs: 0, walkMs: 0, slowest };
      report.grammars[grammar] = stats;
    }
    stats.files += 1;
    stats.bytes += input.size;
    stats.readMs += readMs;
    stats.parseMs += parseMs;
    stats.walkMs += walkMs;
    if (ms > stats.slowest.ms) stats.slowest = slowest;
  }

  if (report.totalMs > 0) {
    report.filesPerSecond = (report.analyzed * 1000) / report.totalMs;
    report.megabytesPerSecond = (report.bytes * 1000) / report.totalMs / 1_000_000;
  }
  return report;
}
