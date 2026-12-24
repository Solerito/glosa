/// El único punto que crea el parser: nadie más llama a `Parser.init` en este worker.
import { createCodeParser, type EngineEvent, type EngineRequest } from "@glosa/engine";
import { createFetchGrammarHost } from "./grammar-host";
import { createHandler, sha256 } from "./handler";

/** `lib` trae el DOM y no el worker: aquí va lo que se usa de `self`. */
interface WorkerScope {
  location: { origin: string };
  onmessage: ((event: { data: EngineRequest }) => void) | null;
  postMessage(event: EngineEvent): void;
}
const scope = self as unknown as WorkerScope;

const handle = createHandler({
  parser: createCodeParser(createFetchGrammarHost(scope.location.origin)),
  post: (event) => scope.postMessage(event),
  now: () => performance.now(),
  hash: sha256,
});

scope.onmessage = ({ data }) => {
  void handle(data);
};
scope.postMessage({ type: "ready" });
