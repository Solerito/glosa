// Pone a cada endpoint los prefijos de sus montajes, que suelen estar en otros archivos, y busca
// quien lo atiende (R8 a R13 y R25 de la 1.5). No conoce ningún marco: solo lo que dice cada
// adaptador de sus enrutadores y montajes. Nada es recursivo: los montajes pueden cerrarse en
// círculo.

import type { ExtractedEndpoint, ExtractedSymbol, RawMount } from "../adapters/types";
import type { Endpoint, Span, SymbolId } from "../model/project";
import type { Names } from "./names";
import type { References } from "./references";
import { Steps } from "./steps";
import type { ModuleTable, Tables } from "./tables";

/** En el proyecto, y de cada enrutador (R25). */
const MAX_ENDPOINTS = 20_000;
const MAX_PREFIXES = 100;
/** Lo que mide como mucho una ruta con sus prefijos. */
const MAX_PATH = 1_000;

interface Prefix {
  path: string;
  /** Se conoce todo hasta la aplicación. */
  isComplete: boolean;
}

interface Edge {
  /** `null`: la aplicación misma. */
  parent: Router | null;
  path: string;
  isExact: boolean;
}

interface Router {
  framework: string | null;
  isRoot: boolean;
  /** Dónde se monta. */
  mounts: Edge[];
  /** A quién se entrega: registra en ellos lo que declaren. */
  passes: Router[];
  prefixes: Prefix[] | null;
  visiting: boolean;
  /** El siguiente montaje por mirar. */
  next: number;
}

const APP: readonly Prefix[] = [{ path: "/", isComplete: true }];

function join(prefix: string, path: string): { path: string; isWhole: boolean } {
  let full = prefix + path;
  if (prefix === "/" || prefix === "") full = path;
  else if (path === "/") full = prefix;
  if (full.length <= MAX_PATH) return { path: full, isWhole: true };
  const last = full.charCodeAt(MAX_PATH - 1);
  const end = last >= 0xd800 && last <= 0xdbff ? MAX_PATH - 1 : MAX_PATH;
  return { path: full.slice(0, end), isWhole: false };
}

export class Routes {
  /** Se ha dejado algo fuera por un tope. */
  truncated = false;
  private readonly tables: Tables;
  private readonly names: Names;
  private readonly references: References;
  private readonly steps: Steps;
  /** Los prefijos llevan su propia cuenta: se miden por lo que ocupan. */
  private readonly work = new Steps();
  private readonly routers = new Map<ModuleTable, Map<string, Router>>();
  /** Las constantes de ruta de cada módulo, por nombre. */
  private readonly constants = new Map<ModuleTable, Map<string, string>>();
  /** Los de todo un marco, sin repetidos. */
  private readonly globals = new Map<string, Map<string, Prefix>>();

  constructor(tables: Tables, names: Names, references: References, steps: Steps) {
    this.tables = tables;
    this.names = names;
    this.references = references;
    this.steps = steps;
  }

  link(): Endpoint[] {
    this.addRouters();
    for (const table of this.tables.modules) {
      // Si a un archivo se le quedaron rutas fuera, a esta lista también le faltan.
      this.truncated ||= table.extraction.diagnostics.some(
        ({ code, params }) => code === "limit-reached" && params.limit === "endpoints",
      );
      for (const mount of table.extraction.mounts) this.mount(table, mount);
    }
    this.adopt();
    return this.endpoints();
  }

  private own(table: ModuleTable, name: string): Router {
    let names = this.routers.get(table);
    if (!names) {
      names = new Map();
      this.routers.set(table, names);
    }
    let found = names.get(name);
    if (!found) {
      found = {
        framework: null,
        isRoot: false,
        mounts: [],
        passes: [],
        prefixes: null,
        visiting: false,
        next: 0,
      };
      names.set(name, found);
    }
    return found;
  }

  private addRouters(): void {
    for (const table of this.tables.modules) {
      for (const { name, framework, isRoot } of table.extraction.routers) {
        const router = this.own(table, name);
        router.framework ??= framework;
        router.isRoot ||= isRoot;
      }
    }
  }

  /** A qué apunta un nombre del módulo, `a` o `a.b`, si es seguro. */
  private symbol(table: ModuleTable, name: string): ExtractedSymbol | null {
    const dot = name.lastIndexOf(".");
    const receiver =
      dot < 0 ? ({ kind: "none" } as const) : ({ kind: "name", name: name.slice(0, dot) } as const);
    const last = name.slice(dot + 1);
    const reference = { kind: "calls", from: table.id, name: last, receiver } as const;
    const found = this.references.call(table, { ...reference, builtinName: true });
    const target = found?.confidence === "exact" ? found.targets[0] : undefined;
    return target?.kind === "symbol" ? this.tables.symbol(target.id) : null;
  }

  private isFromPackage(table: ModuleTable, name: string): boolean {
    const [root = ""] = name.split(".", 1);
    const entities = this.names.lookup(table, table.id, root, () => true);
    return entities?.some(({ kind }) => kind === "external") ?? false;
  }

  /** A qué enrutador lleva un nombre del módulo. `null`: es de un paquete. */
  private router(table: ModuleTable, name: string): Router | null {
    const known = this.routers.get(table)?.get(name);
    const [root = ""] = name.split(".", 1);
    // Una `/` es de dentro de una función: no se busca en otro sitio.
    if (name.includes("/")) return known ?? this.own(table, name);
    const isImported = table.imports.has(root);
    if (!isImported && known) return known;
    // Sin import puede ser de otro archivo: lo sabe quien resuelve las llamadas.
    const symbol = this.symbol(table, name);
    if (symbol && symbol.moduleId !== table.id) return this.declared(symbol.id) ?? known ?? null;
    if (!isImported) return this.own(table, name);
    if (symbol) return this.declared(symbol.id) ?? known ?? null;
    if (this.isFromPackage(table, name)) return null;
    return known ?? this.own(table, name);
  }

  private constant(symbol: ExtractedSymbol): string | null {
    const table = this.tables.module(symbol.moduleId);
    if (!table) return null;
    let found = this.constants.get(table);
    if (!found) {
      found = new Map(table.extraction.constants.map(({ name, value }) => [name, value]));
      this.constants.set(table, found);
    }
    return found.get(symbol.name) ?? null;
  }

  /** El prefijo de un montaje, sabiendo ya qué es el nombre que se lo daba. */
  private prefixOf(table: ModuleTable, { prefix, prefixFrom, isExact }: RawMount) {
    const written = { path: prefix, isExact };
    if (prefixFrom === null) return written;
    const symbol = this.symbol(table, prefixFrom);
    const value = symbol && this.constant(symbol);
    if (value !== null) return { path: value, isExact: true };
    // Un middleware o un enrutador: no era el prefijo.
    const owner = symbol && this.tables.module(symbol.moduleId);
    const isRouter = owner && symbol && this.routers.get(owner)?.get(symbol.name)?.framework;
    const isNot = symbol ? symbol.callable || isRouter : this.isFromPackage(table, prefixFrom);
    return prefix === "/" && isNot ? { path: prefix, isExact: true } : written;
  }

  private declared(id: SymbolId): Router | null {
    const symbol = this.tables.symbol(id);
    const table = symbol && this.tables.module(symbol.moduleId);
    return table ? this.own(table, symbol.name) : null;
  }

  /** El enrutador, plugin o función que hay detrás de `require("./x")`. */
  private moduleRouter(table: ModuleTable, specifier: string, member: string | null) {
    const [target] = this.tables.analyzed(this.tables.resolve(table, specifier));
    if (!target) return null;
    const found = this.names.symbols(this.names.exportsOf(target, member ?? "default"), "call");
    const [symbol] = found;
    if (found.length === 1 && symbol) return this.declared(symbol.id);
    return member === null ? this.own(target, "default") : null;
  }

  private mount(table: ModuleTable, mount: RawMount): void {
    if (!this.steps.spend()) return;
    const { child, prefix, isExact } = mount;
    if (child.kind === "framework") {
      let prefixes = this.globals.get(child.framework);
      if (!prefixes) {
        prefixes = new Map();
        this.globals.set(child.framework, prefixes);
      }
      prefixes.set(`${isExact} ${prefix}`, { path: prefix, isComplete: isExact });
      return;
    }
    const target =
      child.kind === "name"
        ? this.router(table, child.name)
        : this.moduleRouter(table, child.specifier, child.member);
    if (!target) return;
    let parent: Router | null = null;
    if (mount.router !== null) {
      parent = this.router(table, mount.router);
      if (!parent) return;
      if (mount.passes) parent.passes.push(target);
    }
    target.mounts.push({ parent, ...this.prefixOf(table, mount) });
  }

  /** Lo que se registra en algo de un marco es de ese marco. */
  private adopt(): void {
    const pending = [...this.routers.values()].flatMap((names) =>
      [...names.values()].filter(({ framework }) => framework !== null),
    );
    for (let router = pending.pop(); router; router = pending.pop()) {
      for (const child of router.passes) {
        if (child.framework !== null) continue;
        child.framework = router.framework;
        pending.push(child);
      }
    }
  }

  /** Los de un enrutador. Antes, los de aquellos donde se monta, con una pila. */
  private prefixes(router: Router): readonly Prefix[] {
    const stack = [router];
    for (let current = stack.at(-1); current; current = stack.at(-1)) {
      if (current.prefixes) {
        stack.pop();
        continue;
      }
      current.visiting = true;
      let waiting: Router | null = null;
      while (current.next < current.mounts.length && !waiting) {
        const { parent } = current.mounts[current.next] as Edge;
        current.next += 1;
        // Uno que se está mirando cierra un círculo: no aporta nada.
        if (parent && !parent.prefixes && !parent.visiting) waiting = parent;
      }
      if (waiting) stack.push(waiting);
      else {
        current.prefixes = this.combine(current);
        stack.pop();
      }
    }
    return router.prefixes ?? [];
  }

  private combine({ mounts, isRoot }: Router): Prefix[] {
    const found = new Map<string, boolean>();
    for (const { parent, path, isExact } of mounts) {
      for (const before of parent ? (parent.prefixes ?? []) : APP) {
        if (!this.work.spend(1 + before.path.length + path.length)) {
          this.truncated = true;
          // Sin ninguno, sus rutas se perderían: salen sin prefijo y como dudosas.
          if (found.size === 0) return [{ path: "/", isComplete: false }];
          return [...found].map(([path, isComplete]) => ({ path, isComplete }));
        }
        const full = join(before.path, path);
        const isComplete = before.isComplete && isExact && full.isWhole;
        const known = found.get(full.path);
        if (known === undefined && found.size >= MAX_PREFIXES) this.truncated = true;
        else found.set(full.path, isComplete || known === true);
      }
    }
    // Sin montar, o solo montado en sí mismo.
    if (found.size === 0) return [{ path: "/", isComplete: mounts.length === 0 && isRoot }];
    return [...found].map(([path, isComplete]) => ({ path, isComplete }));
  }

  /** El prefijo de todo un marco. Con varios distintos no se sabe cuál es de cada uno (R9). */
  private global(framework: string): Prefix | null {
    const found = this.globals.get(framework);
    if (!found) return null;
    const [first] = found.values();
    return found.size === 1 && first ? first : { path: "/", isComplete: false };
  }

  private endpoints(): Endpoint[] {
    const endpoints: Endpoint[] = [];
    for (const table of this.tables.modules) {
      const written = [...table.extraction.endpoints].sort(
        (a, b) => a.at.span.startOffset - b.at.span.startOffset,
      );
      for (const extracted of written) {
        const { router: name, method, rawPath, at } = extracted;
        const router = name === null ? null : this.router(table, name);
        if (name !== null && !router) continue;
        const framework = extracted.framework ?? router?.framework ?? null;
        if (framework === null) continue;
        const global = this.global(framework);
        let handlerId: SymbolId | null | undefined;
        for (const prefix of router ? this.prefixes(router) : APP) {
          let full = join(prefix.path, extracted.path);
          let isComplete = prefix.isComplete && full.isWhole;
          if (global) {
            full = join(global.path, full.path);
            isComplete &&= global.isComplete && full.isWhole;
          }
          if (endpoints.length >= MAX_ENDPOINTS) {
            this.truncated = true;
            return endpoints;
          }
          handlerId = handlerId === undefined ? this.handler(table, extracted) : handlerId;
          const confidence = isComplete ? extracted.confidence : "inferred";
          const path = full.path;
          endpoints.push({ method, path, rawPath, framework, handlerId, confidence, at });
        }
      }
    }
    return endpoints;
  }

  /** Quien lo atiende, solo si es seguro y se puede llamar (R11). */
  private handler(table: ModuleTable, endpoint: ExtractedEndpoint): SymbolId | null {
    const { handler, handlerId, at } = endpoint;
    if (handlerId !== null || !handler) return handlerId;
    const { name, receiver } = handler;
    if (receiver.kind === "export") {
      const found = this.names.symbols(this.names.exportsOf(table, name), "call");
      const [symbol] = found;
      return found.length === 1 && symbol && !this.steps.exhausted ? symbol.id : null;
    }
    const from = this.innermost(table, at.span) ?? table.id;
    // Un nombre que se parece no basta: como si fuera el de un tipo integrado.
    const reference = { kind: "calls", from, name, receiver, builtinName: true } as const;
    const found = this.references.call(table, reference);
    const target = found?.targets[0];
    if (found?.confidence !== "exact" || target?.kind !== "symbol") return null;
    if (this.steps.exhausted || !this.tables.symbol(target.id)?.callable) return null;
    return target.id;
  }

  /** El símbolo más interno que contiene la posición: los padres van antes que sus hijos. */
  private innermost(table: ModuleTable, { startOffset }: Span): SymbolId | null {
    const { symbols } = table.extraction;
    if (!this.steps.spend(symbols.length)) return null;
    let found: SymbolId | null = null;
    for (const { id, span } of symbols) {
      if (span.startOffset <= startOffset && startOffset < span.endOffset) found = id;
    }
    return found;
  }
}
