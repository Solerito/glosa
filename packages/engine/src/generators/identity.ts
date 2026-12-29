// Qué declaraciones son un mismo símbolo, y cuáles de ellas se enseñan. Lo usan la referencia, la
// cobertura, el diagrama de clases y la web: un solo criterio.
import type { SymbolId, SymbolKind, SymbolNode } from "../model/project";

/** En un tipo, el número de genéricos lo distingue; en una función, es una sobrecarga más. */
const TYPES: ReadonlySet<SymbolKind> = new Set([
  "class",
  "interface",
  "struct",
  "record",
  "enum",
  "type-alias",
  "delegate",
]);

/** De cada símbolo, su número de genéricos; 0 si no es un tipo. */
export const arityOf = ({ kind, typeParameters }: SymbolNode): number =>
  TYPES.has(kind) ? typeParameters.length : 0;

/**
 * Lo que comparten los que se leen con el mismo nombre. De un tipo, solo el nombre: `static` y la
 * clase de tipo no se ven en un título. De lo demás, además la clase y si es `static`, que
 * distingue miembros.
 */
export const nameKey = ({ qualifiedName, kind, modifiers }: SymbolNode): string =>
  JSON.stringify(
    TYPES.has(kind) ? [qualifiedName] : [qualifiedName, kind, modifiers.includes("static")],
  );

/** Una función decorada que se llama `_`: el nombre dice que no importa, así que no es sobrecarga. */
export const isAnonymous = ({ name, decorators }: SymbolNode): boolean =>
  name === "_" && decorators.length > 0;

/**
 * La identidad de cada símbolo: las declaraciones con la misma son uno. Juntas van las sobrecargas y
 * los tipos declarados en partes; `Result` y `Result<T>` son dos, con sus miembros. Una función
 * decorada que se llama `_` es siempre la suya: el nombre dice que no importa.
 */
export function symbolKeys(symbols: readonly SymbolNode[]): Map<SymbolId, string> {
  const byId = new Map(symbols.map((symbol) => [symbol.id, symbol]));
  /** Los genéricos de cada uno y de quienes lo contienen, como un número. */
  const nesting = new Map<SymbolId, number>();
  const numbers = new Map<string, number>();
  const nestingOf = (symbol: SymbolNode): number => {
    const chain = new Set<SymbolNode>();
    let current: SymbolNode | undefined = symbol;
    while (current && !nesting.has(current.id) && !chain.has(current)) {
      chain.add(current);
      current = current.parentId === null ? undefined : byId.get(current.parentId);
    }
    let found = (current && nesting.get(current.id)) ?? 0;
    for (const inside of [...chain].reverse()) {
      const arity = arityOf(inside);
      if (found > 0 || arity > 0) {
        const step = `${found},${arity}`;
        const known = numbers.get(step);
        found = known ?? numbers.size + 1;
        if (known === undefined) numbers.set(step, found);
      }
      nesting.set(inside.id, found);
    }
    return found;
  };
  return new Map(
    symbols.map((symbol) => {
      const { id, moduleId, kind } = symbol;
      const key = [moduleId, nameKey(symbol), kind, nestingOf(symbol)];
      return [id, JSON.stringify(isAnonymous(symbol) ? [...key, id] : key)];
    }),
  );
}

const isPrivateMember = ({ visibility, parentId }: SymbolNode) =>
  visibility === "private" && parentId !== null;

/**
 * Las que se enseñan. De un tipo, todas: son sus partes. De lo demás, las sobrecargas privadas no, si
 * hay alguna que no lo es.
 */
export function shownDeclarations<T extends SymbolNode>(declarations: readonly T[]): T[] {
  const open = declarations.filter(
    (declaration) => TYPES.has(declaration.kind) || !isPrivateMember(declaration),
  );
  return open.length > 0 ? open : [...declarations];
}

/** Lo que `analysis` necesita y no puede importar. */
export const IDENTITY = { symbolKeys, shownDeclarations };
