// Código roto: qué cabeceras no son de fiar, cuántos errores hay y los `export` que se han
// quedado dentro de una función por una llave sin cerrar.
import type { Item } from "./context";
import { isBroken, type SyntaxNode } from "./source";

/** ¿Hay un error en algún hijo que no sea de los de `except`, como el cuerpo? */
export function headerBroken(node: SyntaxNode, ...except: (SyntaxNode | null)[]): boolean {
  if (node.isError) return true;
  if (!node.hasError) return false;
  return node.children.some(
    (child) => isBroken(child) && !except.some((skip) => skip?.id === child.id),
  );
}

const isNoise = (node: SyntaxNode) => node.type === "comment" || node.type === "decorator";
const isFailure = (node: SyntaxNode) => node.isError || node.isMissing;

/**
 * Los hijos pegados en la misma línea a un trozo que no se ha entendido: es parte de su cabecera.
 * En Flow, `p: string` se lee como un error `p:` seguido de un campo llamado `string`.
 */
export function contaminated(source: string, children: readonly SyntaxNode[]): Set<number> {
  const found = new Set<number>();
  let previous: SyntaxNode | null = null;
  for (const child of children) {
    if (isNoise(child)) continue;
    if (previous && isFailure(previous) && previous.endPosition.row === child.startPosition.row) {
      found.add(child.id);
    }
    previous = child;
  }
  let next: SyntaxNode | null = null;
  for (let at = children.length - 1; at >= 0; at -= 1) {
    const child = children[at] as SyntaxNode;
    if (isNoise(child)) continue;
    // Lo que acaba en `}` o `;` está cerrado: lo que venga detrás no es suyo.
    const closed = "};".includes(source.charAt(child.endIndex - 1));
    if (next && isFailure(next) && !closed && next.startPosition.row === child.endPosition.row) {
      found.add(child.id);
    }
    next = child;
  }
  return found;
}

/** Cuántos trozos no se entienden y dónde está el primero. */
export function syntaxErrors(root: SyntaxNode): { count: number; first: SyntaxNode } {
  let count = 0;
  let first: SyntaxNode | null = null;
  const stack = [root];
  for (let node = stack.pop(); node; node = stack.pop()) {
    if (isFailure(node)) {
      count += 1;
      first ??= node;
    } else if (node.hasError) {
      const { children } = node;
      for (let at = children.length - 1; at >= 0; at -= 1) stack.push(children[at] as SyntaxNode);
    }
  }
  return { count: Math.max(count, 1), first: first ?? root };
}

/** Los `export` de dentro de una sentencia con errores, que se tratan como de primer nivel (R20). */
export function lostExports(
  source: string,
  statement: SyntaxNode,
  namespaceBodies: ReadonlySet<number>,
): Item[] {
  const found: Item[] = [];
  const stack = [statement];
  for (let node = stack.pop(); node; node = stack.pop()) {
    if (namespaceBodies.has(node.id)) continue;
    const { children } = node;
    const broken = contaminated(source, children);
    for (let at = children.length - 1; at >= 0; at -= 1) {
      const child = children[at] as SyntaxNode;
      if (child.type === "export_statement") {
        found.push({ node: child, parent: null, broken: broken.has(child.id) });
      } else if (child.hasError) {
        stack.push(child);
      }
    }
  }
  return found.sort((a, b) => a.node.startIndex - b.node.startIndex);
}
