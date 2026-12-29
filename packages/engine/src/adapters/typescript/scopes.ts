// Qué nombres son locales (R7 de la 1.4). Los ámbitos y los usos se apuntan en orden mientras se
// recorre el árbol, y se resuelven al final: un nombre vale en todo su ámbito, también antes de
// declararse. Repasar la lista es lineal; subir de ámbito en ámbito desde cada uso, no.
import type { RawReference } from "../types";
import type { Draft } from "./context";

/** Para qué vale un nombre. Un tipo local no tapa a una función que se llame igual. */
export const VALUE = 1;
export const TYPE = 2;
export const IMPORTED = 4;

export interface Scope {
  names: Map<string, number> | null;
  /** Solo en el módulo y en los `namespace`, cuyas declaraciones son símbolos. */
  container: Container | null;
}

export interface Container {
  /** `null`: el módulo. */
  draft: Draft | null;
  /** El `namespace` no ha llegado a ser símbolo. */
  lost: boolean;
}

/** Una llamada o una herencia, con lo que hace falta para saber si es de algo local. */
export interface Use {
  kind: RawReference["kind"];
  role: typeof VALUE | typeof TYPE;
  name: string;
  receiver: RawReference["receiver"];
  /** El primer nombre: el que se busca. `null` si no empieza por uno. */
  root: string | null;
  owner: Draft | null;
  start: number;
  end: number;
  /** Lo llama el `this` de una clase que no es un símbolo. */
  isOwn?: boolean;
}

/** Qué ámbito declara un nombre, visto desde donde se pregunta. `null`: ninguno. */
export interface Question {
  asked: string;
  isType: boolean;
  scope: Scope | null;
}

export function declareName(scope: Scope, name: string, flags: number): void {
  scope.names ??= new Map();
  scope.names.set(name, (scope.names.get(name) ?? 0) | flags);
}

export type Found =
  /** Es de una función o de un bloque. */
  | "local"
  /** Es un símbolo o algo importado: lo busca el enlazador. */
  | "linkable"
  /** No se declara en ningún ámbito que lo contenga. */
  | "undeclared";

export class ScopeLog {
  private readonly events: (Scope | Use | Question | null)[] = [];

  open(container: Container | null = null): Scope {
    const scope: Scope = { names: null, container };
    this.events.push(scope);
    return scope;
  }

  close(): void {
    this.events.push(null);
  }

  use(use: Use): void {
    this.events.push(use);
  }

  /** La respuesta se rellena al resolver. */
  ask(name: string, isType: boolean): Question {
    const question: Question = { asked: name, isType, scope: null };
    this.events.push(question);
    return question;
  }

  /**
   * Contesta las preguntas y llama a `visit` con cada uso, en orden, y con lo que es su primer
   * nombre. Se puede repetir.
   */
  resolve(
    isSymbol: (container: Container, name: string) => boolean = () => false,
    visit: (use: Use, found: Found) => void = () => {},
  ): void {
    // De cada nombre, los ámbitos abiertos que lo declaran. Los tipos, aparte.
    const values = new Map<string, Scope[]>();
    const types = new Map<string, Scope[]>();
    const open: Scope[] = [];
    const each = (scope: Scope, action: (stacks: Map<string, Scope[]>, name: string) => void) => {
      for (const [name, flags] of scope.names ?? []) {
        if (flags & VALUE) action(values, name);
        if (flags & TYPE) action(types, name);
      }
    };

    for (const event of this.events) {
      if (event === null) {
        const scope = open.pop();
        if (scope) each(scope, (stacks, name) => stacks.get(name)?.pop());
      } else if ("container" in event) {
        open.push(event);
        each(event, (stacks, name) => {
          const stack = stacks.get(name);
          if (stack) stack.push(event);
          else stacks.set(name, [event]);
        });
      } else if ("asked" in event) {
        const stacks = event.isType ? types : values;
        event.scope = stacks.get(event.asked)?.at(-1) ?? null;
      } else {
        const { root, role } = event;
        const scope = root === null ? null : (role === VALUE ? values : types).get(root)?.at(-1);
        if (!scope) visit(event, "undeclared");
        else {
          const imported = ((scope.names?.get(root as string) ?? 0) & IMPORTED) !== 0;
          const { container } = scope;
          const linkable = container && (imported || isSymbol(container, root as string));
          visit(event, linkable ? "linkable" : "local");
        }
      }
    }
  }
}
