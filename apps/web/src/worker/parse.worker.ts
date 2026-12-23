/// El único punto que crea el parser: nadie más llama a `Parser.init` en este worker.
import { createCodeParser } from "@glosa/engine";
import { createFetchGrammarHost } from "./grammar-host";
import { type JobContext, runJob } from "./job";
import type { WorkerEvent, WorkerRequest } from "./protocol";

/** `lib` trae el DOM y no el worker: aquí va lo que se usa de `self`. */
interface WorkerScope {
  location: { origin: string };
  onmessage: ((event: { data: WorkerRequest }) => void) | null;
  postMessage(event: WorkerEvent): void;
}
const scope = self as unknown as WorkerScope;

const context: JobContext = {
  parser: createCodeParser(createFetchGrammarHost(scope.location.origin)),
  post: (event) => scope.postMessage(event),
  now: () => performance.now(),
  loaded: new Set(),
};

scope.onmessage = ({ data }) => {
  // Un fallo no previsto llega al supervisor como evento `error`.
  runJob(context, data).catch((error: unknown) => {
    setTimeout(() => {
      throw error;
    });
  });
};
scope.postMessage({ type: "ready" });
