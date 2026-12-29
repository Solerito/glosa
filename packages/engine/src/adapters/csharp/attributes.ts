// Los atributos de una clase o de un método que dicen algo de sus rutas (R13 a R15).
import type { Endpoint } from "../../model/project";
import type { SyntaxNode } from "../shared/source";
import type { RouteTemplate, ScopedAction, ScopedFramework } from "../types";
import { childrenOf, textOf, typeRefOf, unwrap } from "./nodes";
import { isText, templateOf } from "./strings";

/** Los de ASP.NET que se entienden en un método. */
const MAX_ATTRIBUTES = 100;

export const MVC = "Microsoft.AspNetCore.Mvc";

export interface Attribute {
  /** Sin espacio de nombres ni `Attribute`. */
  name: string;
  qualifier: string;
  /** Su nombre tal como está escrito, entero. */
  written: string;
  node: SyntaxNode;
  positional: SyntaxNode[];
  named: Map<string, SyntaxNode>;
}

export function attributesOf(source: string, node: SyntaxNode): Attribute[] {
  const found: Attribute[] = [];
  for (const list of node.namedChildren) {
    if (list.type !== "attribute_list") continue;
    for (const attribute of list.namedChildren) {
      if (attribute.type === "attribute_target_specifier") break;
      if (attribute.type !== "attribute") continue;
      const ref = typeRefOf(source, attribute.childForFieldName("name"));
      if (!ref) continue;
      const dot = ref.name.lastIndexOf(".");
      const last = ref.name.slice(dot + 1);
      const positional: SyntaxNode[] = [];
      const named = new Map<string, SyntaxNode>();
      const args = attribute.namedChildren.find((c) => c.type === "attribute_argument_list");
      for (const argument of args ? childrenOf(args) : []) {
        const parts = childrenOf(argument);
        const value = parts.at(-1);
        if (!value) continue;
        const label = parts.length > 1 ? parts[0] : undefined;
        if (label) named.set(textOf(source, label).slice(0, 40), value);
        else positional.push(value);
      }
      const isSuffixed = last.endsWith("Attribute") && last.length > "Attribute".length;
      found.push({
        name: isSuffixed ? last.slice(0, -"Attribute".length) : last,
        qualifier: dot < 0 ? "" : ref.name.slice(0, dot).replace(/^global::/, ""),
        written: ref.name,
        node: attribute,
        positional,
        named,
      });
      if (found.length >= MAX_ATTRIBUTES) return found;
    }
  }
  return found;
}

/** Escrito sin más, o con el espacio de nombres del marco. */
const isFramework = ({ qualifier }: Attribute) => qualifier === "" || qualifier === MVC;

export const isQualified = (attribute: Attribute) => attribute.qualifier === MVC;

/** `~/x` es desde la raíz, como `/x`: el enlazador solo sabe lo segundo. */
function routeOf(source: string, node: SyntaxNode): RouteTemplate {
  const template = templateOf(source, node);
  const [first] = template.pieces;
  if (first && "text" in first && first.text.startsWith("~/")) first.text = first.text.slice(1);
  return template;
}

export function routesOf(source: string, attributes: readonly Attribute[]): RouteTemplate[] {
  return attributes
    .filter((attribute) => attribute.name === "Route" && isFramework(attribute))
    .flatMap(({ positional, named }) => {
      const value = positional[0] ?? named.get("template");
      return value ? [routeOf(source, value)] : [];
    });
}

export const FRAMEWORK: ScopedFramework = {
  name: "aspnet",
  space: MVC,
  attributeSuffix: "Attribute",
  slots: { controller: "[controller]", action: "[action]", area: "[area]" },
};

export function controllerOf(source: string, attributes: readonly Attribute[]) {
  const ours = attributes.filter(isFramework);
  const area = ours.find((attribute) => attribute.name === "Area")?.positional[0];
  const written = area && isText(area) ? templateOf(source, area).raw : null;
  const present = (name: string) => (ours.some((it) => it.name === name) ? [name] : []);
  const relevant = ours.filter(({ name }) =>
    ["ApiController", "Route", "Area", "NonController"].includes(name),
  );
  return {
    isMarked: ours.some((attribute) => attribute.name === "ApiController"),
    isExcluded: ours.some((attribute) => attribute.name === "NonController"),
    routes: routesOf(source, ours),
    area: written,
    guards: {
      marker: present("ApiController"),
      base: [] as string[],
      routes: present("Route"),
      area: present("Area"),
    },
    isQualified: relevant.some(isQualified),
  };
}

const VERBS: ReadonlyMap<string, Endpoint["method"]> = new Map([
  ["HttpGet", "GET"],
  ["HttpPost", "POST"],
  ["HttpPut", "PUT"],
  ["HttpPatch", "PATCH"],
  ["HttpDelete", "DELETE"],
  ["HttpHead", "HEAD"],
  ["HttpOptions", "OPTIONS"],
]);

const METHODS: ReadonlySet<string> = new Set(VERBS.values());

export const methodOf = (written: string): Endpoint["method"] | null => {
  const upper = written.toUpperCase() as Endpoint["method"];
  return METHODS.has(upper) ? upper : null;
};

/** El verbo de `"GET"`, `HttpMethods.Get` o `HttpMethod.Get.Method`; `null` si no se lee. */
export function verbOf(source: string, node: SyntaxNode): Endpoint["method"] | null {
  const inner = unwrap(node);
  if (!inner) return null;
  if (isText(inner)) {
    const { pieces, raw } = templateOf(source, inner);
    return pieces.some((piece) => "ref" in piece) ? null : methodOf(raw);
  }
  if (inner.type !== "member_access_expression" || inner.endIndex - inner.startIndex > 80) {
    return null;
  }
  const found = /^(?:HttpMethods|HttpMethod|WebRequestMethods\.Http)\.(\w+)(?:\.Method)?$/.exec(
    textOf(source, inner),
  );
  return found ? methodOf(found[1] as string) : null;
}

/**
 * Los de `object` y los filtros de `Controller`, con los tipos de sus parámetros: se sustituyen, y no
 * son acciones. Una sobrecarga propia con el mismo nombre sí lo es.
 */
const NOT_ACTIONS: ReadonlyMap<string, readonly string[]> = new Map([
  ["ToString", []],
  ["GetHashCode", []],
  ["Equals", ["object"]],
  ["OnActionExecuting", ["actionexecutingcontext"]],
  ["OnActionExecuted", ["actionexecutedcontext"]],
  ["OnActionExecutionAsync", ["actionexecutingcontext", "actionexecutiondelegate"]],
]);

const isNotAction = (name: string, signature: readonly (string | null)[]) => {
  const types = NOT_ACTIONS.get(name);
  return (
    types !== undefined &&
    types.length === signature.length &&
    types.every((type, at) => signature[at]?.split(".").at(-1)?.toLowerCase() === type)
  );
};

/** Los verbos, rutas y exclusiones de un método; los dos primeros vacíos si no dice nada. */
export function actionOf(
  source: string,
  name: string,
  signature: (string | null)[],
  attributes: readonly Attribute[],
): Omit<ScopedAction, "symbol" | "span"> {
  const ours = attributes.filter(isFramework);
  const verbs: ScopedAction["verbs"] = [];
  const routes = routesOf(source, ours);
  // ASP.NET quita el `Async` del final.
  let action = name.replace(/(?<=.)Async$/, "");
  let isRenamed = false;
  let nameTemplate: RouteTemplate | undefined;
  let isExcluded = false;
  const guards: string[] = [];
  let qualified = false;
  for (const attribute of ours) {
    const { positional, named } = attribute;
    const method = VERBS.get(attribute.name);
    if (method) {
      const value = positional[0] ?? named.get("template");
      const template = value ? routeOf(source, value) : null;
      verbs.push({ method, template, isUnknown: false });
    } else if (attribute.name === "AcceptVerbs") {
      const route = named.get("Route");
      const template = route ? routeOf(source, route) : null;
      for (const value of positional.slice(0, 16)) {
        const found = verbOf(source, value);
        verbs.push({ method: found ?? "ANY", template, isUnknown: found === null });
      }
    } else if (attribute.name === "NonAction") isExcluded = true;
    else if (attribute.name === "ActionName") {
      // Un texto o un `nameof` se leen aquí; una constante, al enlazar.
      const value = positional[0];
      const written = value && templateOf(source, value);
      if (written?.pieces.every((piece) => "text" in piece)) action = written.raw;
      else nameTemplate = written;
      isRenamed = true;
    } else if (attribute.name !== "Route") continue;
    guards.push(attribute.name);
    qualified ||= isQualified(attribute);
  }
  isExcluded ||= isNotAction(name, signature);
  const found = { name: action, verbs, routes, isExcluded, guards, isQualified: qualified };
  return { ...found, isRenamed, signature, ...(nameTemplate && { nameTemplate }) };
}
