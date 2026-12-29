/**
 * El modelo que necesita el worker para preparar un diagrama grande. Copiarlo de una vez bloquea la
 * página: viaja a trozos, y sin lo que ningún diagrama mira (comentarios, parámetros).
 */
import type {
  DiagramGraph,
  DiagramRequest,
  EngineEvent,
  EngineRequest,
  ModuleId,
  ProjectModel,
} from "@glosa/engine";

/** De cada trozo, como mucho: copiar tantos tarda unos milisegundos. */
export const PART_SIZE = 4000;

const LISTS = ["modules", "symbols", "relations", "files", "endpoints", "entities"] as const;
type ListName = (typeof LISTS)[number];
type Item<List extends ListName> = ProjectModel[List][number];

/**
 * Lo que viaja de cada lista. El motor pide un `ProjectModel` entero, así que al armarlo en el worker
 * no se puede comprobar: que no falte nada lo mira la prueba de «los mismos cinco grafos».
 */
interface Slim {
  modules: Pick<Item<"modules">, "id" | "name" | "path" | "language">;
  symbols: Pick<
    Item<"symbols">,
    | "id"
    | "moduleId"
    | "parentId"
    | "kind"
    | "name"
    | "qualifiedName"
    | "modifiers"
    | "visibility"
    | "signature"
    | "span"
    // Para saber qué declaraciones son un mismo símbolo.
    | "typeParameters"
    | "decorators"
  >;
  relations: Item<"relations">;
  files: Pick<Item<"files">, "path" | "isTest" | "role" | "status">;
  endpoints: Item<"endpoints">;
  entities: Item<"entities">;
}

export type ModelPart =
  | {
      [List in ListName]: {
        type: "diagram-part";
        list: List;
        items: Slim[List][];
        first: boolean;
      };
    }[ListName]
  | { type: "diagram-facts"; docker: ProjectModel["facts"]["docker"] };

export type DiagramJob =
  | ModelPart
  | { type: "diagram"; jobId: string; request: DiagramRequest; cycles: boolean }
  /** Ese proyecto ya no está: que no ocupe memoria. */
  | { type: "diagram-forget" };

export interface Built {
  graph: DiagramGraph;
  /** Solo en el de dependencias. */
  cycles: ModuleId[][];
}

export type DiagramEvent = { type: "diagram"; jobId: string } & Built;

/** Lo que va y viene del worker: el protocolo del motor y lo de los diagramas, que es de la web. */
export type WebRequest = EngineRequest | DiagramJob;
/** El archivo elegido no se ha podido leer: solo lo sabe quien lo lee. */
type UnreadEvent = {
  type: "failure";
  jobId: string;
  code: "file-unreadable";
  params: Record<string, never>;
};

export type WebEvent = EngineEvent | DiagramEvent | UnreadEvent;

const SLIM: { [List in ListName]: (item: Item<List>) => Slim[List] } = {
  modules: ({ id, name, path, language }) => ({ id, name, path, language }),
  symbols: (symbol) => {
    const { id, moduleId, parentId, kind, name, qualifiedName } = symbol;
    const { modifiers, visibility, signature, span, typeParameters, decorators } = symbol;
    const own = { id, moduleId, parentId, kind, name, qualifiedName };
    return { ...own, modifiers, visibility, signature, span, typeParameters, decorators };
  },
  relations: (item) => item,
  files: ({ path, isTest, role, status }) => ({ path, isTest, role, status }),
  endpoints: (item) => item,
  entities: (item) => item,
};

export function* modelParts(model: ProjectModel): Generator<ModelPart> {
  for (const list of LISTS) {
    const items: readonly unknown[] = model[list];
    const slim = SLIM[list] as (item: unknown) => unknown;
    // Aunque esté vacía: la primera parte de cada lista la empieza de cero.
    for (let at = 0; at === 0 || at < items.length; at += PART_SIZE) {
      const part = items.slice(at, at + PART_SIZE).map(slim);
      yield { type: "diagram-part", list, items: part, first: at === 0 } as ModelPart;
    }
  }
  yield { type: "diagram-facts", docker: model.facts.docker };
}

/** Lo que va guardando el worker. */
export function createModelAssembler() {
  let found: Record<string, unknown> = {};
  return {
    add(part: ModelPart) {
      if (part.type === "diagram-facts") {
        found.facts = { docker: part.docker };
        return;
      }
      if (part.first) found[part.list] = [];
      const list = found[part.list] as unknown[];
      for (const item of part.items) list.push(item);
    },
    clear() {
      found = {};
    },
    model: () => found as unknown as ProjectModel,
  };
}
