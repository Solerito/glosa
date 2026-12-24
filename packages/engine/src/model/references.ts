// Lo que el esquema no ve: que nada apunte a lo que no existe. Todo en una pasada y sin
// recursión, porque los datos pueden traer miles de niveles.
import type { StoredProject } from "./output";
import type { Fact, FactList, FilePath, SymbolNode } from "./project";

function hasParentCycle(symbols: readonly SymbolNode[]): boolean {
  const parents = new Map(symbols.map((symbol) => [symbol.id, symbol.parentId]));
  // Cuyos antepasados ya se sabe que acaban: cada símbolo se recorre una sola vez.
  const done = new Set<string>();
  for (const symbol of symbols) {
    const walk = new Set<string>();
    for (let id: string | null = symbol.id; id !== null && !done.has(id); ) {
      if (walk.has(id)) return true;
      walk.add(id);
      id = parents.get(id) ?? null;
    }
    for (const id of walk) done.add(id);
  }
  return false;
}

function factPaths(fact: Fact<unknown> | FactList<unknown>): FilePath[] {
  if (fact.status === "found") {
    const sources = "items" in fact ? fact.items.flatMap((item) => item.sources) : fact.sources;
    return sources.map((source) => source.path);
  }
  if (fact.status === "conflict") return fact.options.map((option) => option.source.path);
  return [];
}

function readmePaths(fact: Fact<FilePath>): FilePath[] {
  if (fact.status === "found") return [fact.value];
  if (fact.status === "conflict") return fact.options.map((option) => option.value);
  return [];
}

export function hasValidReferences({ model, sources }: StoredProject): boolean {
  const { modules, symbols, relations, endpoints, entities, facts, coverage, diagnostics } = model;

  const files = new Set(model.files.map((file) => file.path));
  const sourcePaths = sources.map(([path]) => path);
  const moduleIds = new Set(modules.map((module) => module.id));
  /** De cada símbolo, su módulo. */
  const moduleOf = new Map(symbols.map((symbol) => [symbol.id, symbol.moduleId]));
  // Un origen puede ser módulo o símbolo: entre los dos tampoco se repiten.
  const nodeIds = new Set([...moduleIds, ...moduleOf.keys()]);
  const hasDuplicates =
    files.size !== model.files.length ||
    new Set(sourcePaths).size !== sources.length ||
    new Set(modules.map((module) => module.path)).size !== modules.length ||
    nodeIds.size !== modules.length + symbols.length;
  if (hasDuplicates) return false;

  const paths = [
    ...sourcePaths,
    ...modules.map((module) => module.path),
    ...relations.map((relation) => relation.at.path),
    ...endpoints.map((endpoint) => endpoint.at.path),
    ...entities.map((entity) => entity.at.path),
    ...Object.values(facts).flatMap(factPaths),
    ...readmePaths(facts.existingReadme),
    ...diagnostics.flatMap((diagnostic) => (diagnostic.at ? [diagnostic.at.path] : [])),
  ];

  return (
    paths.every((path) => files.has(path)) &&
    modules.every(
      (module) =>
        // Los suyos; `exports` puede apuntar a otro módulo, por las reexportaciones.
        module.symbolIds.every((id) => moduleOf.get(id) === module.id) &&
        module.exports.every(({ symbolId }) => symbolId === null || moduleOf.has(symbolId)),
    ) &&
    symbols.every(
      (symbol) =>
        moduleIds.has(symbol.moduleId) &&
        (symbol.parentId === null || moduleOf.get(symbol.parentId) === symbol.moduleId),
    ) &&
    relations.every(
      (relation) =>
        nodeIds.has(relation.from) &&
        relation.targets.every(
          (target) =>
            target.kind === "external" ||
            (target.kind === "symbol" ? moduleOf : moduleIds).has(target.id),
        ),
    ) &&
    endpoints.every(({ handlerId }) => handlerId === null || moduleOf.has(handlerId)) &&
    coverage.byModule.every(({ moduleId }) => moduleIds.has(moduleId)) &&
    coverage.missing.every(({ symbolId }) => moduleOf.has(symbolId)) &&
    !hasParentCycle(symbols)
  );
}
