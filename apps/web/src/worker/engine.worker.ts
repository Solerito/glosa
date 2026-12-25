/// El único punto que crea el parser: nadie más llama a `Parser.init` en este worker.
import { createCodeParser, createHighlighter } from "@glosa/engine";
import type { WebEvent, WebRequest } from "./diagram-model";
import { createFetchGrammarHost } from "./grammar-host";
import { createHandler, sha256 } from "./handler";

/** `lib` trae el DOM y no el worker: aquí va lo que se usa de `self`. */
interface WorkerScope {
  location: { origin: string };
  onmessage: ((event: { data: WebRequest }) => void) | null;
  postMessage(event: WebEvent, transfer?: ArrayBuffer[]): void;
}
const scope = self as unknown as WorkerScope;

const grammars = createFetchGrammarHost(scope.location.origin);
const handle = createHandler({
  parser: createCodeParser(grammars),
  highlighter: createHighlighter(grammars),
  post: (event, transfer) => scope.postMessage(event, transfer),
  now: () => performance.now(),
  hash: sha256,
});

scope.onmessage = ({ data }) => {
  void handle(data);
};
scope.postMessage({ type: "ready" });
