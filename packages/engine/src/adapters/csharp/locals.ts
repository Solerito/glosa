// Los ámbitos de un método y qué se sabe de cada nombre local: su tipo escrito y, si es algo donde
// se declaran rutas, cuál.
import type { TypeRef } from "../types";

/** Bloques y lambdas unos dentro de otros: cada nombre se busca subiendo por ellos. */
export const MAX_SCOPES = 64;

export interface Local {
  /** El escrito, o el que se ve en lo que se le da; `null`: no se sabe. */
  type: TypeRef | null;
  /** `var`: el tipo sale de lo que se le asigna. */
  isInferred: boolean;
  /** Se le asigna después otra cosa: lo que se deducía ya no es seguro. */
  isReassigned: boolean;
  /** Se declaran rutas en él: `null` es la aplicación y un texto, el enrutador. */
  router?: string | null;
  /**
   * Monta la tubería (`IApplicationBuilder`): de qué enrutador es. Sobre ella no se declara nada;
   * solo su `UseEndpoints` da un sitio, y es ese.
   */
  pipeline?: string | null;
  /** Lo que recibe una lambda de `Map` o `MapWhen`: la rama no se entiende. */
  isBranch?: boolean;
  /** La tubería que recibe `UseWhen`: un `Map` sobre ella abre una rama. */
  isConditional?: boolean;
  /** Declarado con un tipo de sitio de rutas o de tubería y aún sin valor: cuál. */
  pending?: string | undefined;
  /** `WebApplication.CreateBuilder(…)`. */
  isHostBuilder?: boolean;
}

export interface Scope {
  parent: Scope | null;
  depth: number;
  names: Map<string, Local>;
  typeParameters: Set<string>;
  /** Demasiado hondo: no se sabe qué tapa a qué. */
  isBlind: boolean;
}

export function createScope(parent: Scope | null): Scope {
  if (parent && parent.depth >= MAX_SCOPES) return { ...parent, isBlind: true };
  return {
    parent,
    depth: parent ? parent.depth + 1 : 0,
    names: new Map(),
    typeParameters: new Set(),
    isBlind: parent?.isBlind ?? false,
  };
}

export const createLocal = (type: TypeRef | null, isInferred = false): Local => ({
  type,
  isInferred,
  isReassigned: false,
});

export function declareLocal(scope: Scope, name: string | null, local: Local): void {
  if (name !== null) scope.names.set(name, local);
}

export function findLocal(scope: Scope, name: string): Local | null {
  for (let at: Scope | null = scope; at; at = at.parent) {
    const found = at.names.get(name);
    if (found) return found;
  }
  return null;
}

export function isTypeParameter(scope: Scope, name: string): boolean {
  for (let at: Scope | null = scope; at; at = at.parent) {
    if (at.typeParameters.has(name)) return true;
  }
  return false;
}
