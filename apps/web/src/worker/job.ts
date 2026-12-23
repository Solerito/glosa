/** Lo que hace el worker con un trabajo, separado de `self` para poder probarlo. */
import {
  type CodeParser,
  GrammarLoadError,
  RuntimeCrashedError,
  RuntimeLoadError,
  type SyntaxTree,
} from "@glosa/engine";
import type { GrammarName } from "./files";
import type { FileResult, QueuedFile, WorkerEvent, WorkerRequest } from "./protocol";

export interface JobContext {
  parser: CodeParser;
  post: (event: WorkerEvent) => void;
  now: () => number;
  /** Gramáticas ya cargadas en este worker: duran más que un trabajo. */
  loaded: Set<GrammarName>;
}

const NEVER_ABORTED = { aborted: false };

/** Recorre el árbol entero: aproxima, por lo bajo, lo que costará `extract`. */
export function walkTree(tree: SyntaxTree): { nodes: number; errorNodes: number } {
  const cursor = tree.walk();
  let nodes = 0;
  let errorNodes = 0;
  try {
    for (;;) {
      nodes += 1;
      if (cursor.nodeType === "ERROR" || cursor.nodeIsMissing) errorNodes += 1;
      if (cursor.gotoFirstChild()) continue;
      while (!cursor.gotoNextSibling()) {
        if (!cursor.gotoParent()) return { nodes, errorNodes };
      }
    }
  } finally {
    cursor.delete();
  }
}

/** `false` si hay que dejar el trabajo: el supervisor terminará este worker. */
async function load(
  context: JobContext,
  failed: Set<GrammarName>,
  jobId: string,
  next: QueuedFile,
): Promise<boolean> {
  const { parser, post, now, loaded } = context;
  const { grammar, index } = next;
  post({ type: "loading", jobId, index, grammar });
  const start = now();
  try {
    // Un texto vacío carga la gramática sin contar como tiempo de ningún archivo.
    const request = { source: "", grammar, timeLimitMs: 60_000, signal: NEVER_ABORTED, now };
    const result = await parser.parse(request, () => true);
    if (result.status !== "parsed") {
      post({ type: "runtime-crashed", jobId, index });
      return false;
    }
  } catch (error) {
    if (error instanceof RuntimeLoadError) {
      post({ type: "runtime-load-failed", jobId });
      return false;
    }
    if (error instanceof RuntimeCrashedError) {
      post({ type: "runtime-crashed", jobId, index });
      return false;
    }
    failed.add(grammar);
    post({ type: "grammar-failed", jobId, grammar });
    return true;
  }
  loaded.add(grammar);
  post({ type: "loaded", jobId, grammar, ms: now() - start });
  return true;
}

export async function runJob(context: JobContext, request: WorkerRequest): Promise<void> {
  const { parser, post, now, loaded } = context;
  const { jobId, fileTimeMs } = request;
  // De este trabajo y de ninguno más: el siguiente reintenta, por si fue la descarga.
  const failed = new Set<GrammarName>();

  for (const next of request.files) {
    const { index, grammar, file } = next;
    if (!loaded.has(grammar) && !failed.has(grammar)) {
      if (!(await load(context, failed, jobId, next))) return;
    }
    // Las saltadas por gramática las anota el supervisor al recibir `grammar-failed`.
    if (failed.has(grammar)) continue;

    const done = (result: FileResult) => post({ type: "file", jobId, index, result });

    post({ type: "reading", jobId, index });
    const readStart = now();
    let source: string;
    try {
      source = await file.text();
    } catch {
      done({ status: "read-error" });
      continue;
    }
    const readMs = now() - readStart;

    post({ type: "parsing", jobId, index });
    const parseStart = now();
    try {
      const result = await parser.parse(
        { source, grammar, timeLimitMs: fileTimeMs, signal: NEVER_ABORTED, now },
        (tree) => {
          const walkStart = now();
          const counts = walkTree(tree);
          return { ...counts, parseMs: walkStart - parseStart, walkMs: now() - walkStart };
        },
      );
      if (result.status === "crashed") {
        post({ type: "crashed", jobId, index });
        return;
      }
      if (result.status === "parsed") done({ status: "parsed", readMs, ...result.value });
      else done({ status: "timeout" });
    } catch (error) {
      if (error instanceof RuntimeCrashedError) {
        post({ type: "runtime-crashed", jobId, index });
        return;
      }
      if (error instanceof RuntimeLoadError) {
        post({ type: "runtime-load-failed", jobId });
        return;
      }
      if (error instanceof GrammarLoadError) {
        failed.add(grammar);
        post({ type: "grammar-failed", jobId, grammar });
        continue;
      }
      // Sin el mensaje: podría llevar un trozo del código.
      done({ status: "failed" });
    }
  }
  post({ type: "done", jobId });
}
