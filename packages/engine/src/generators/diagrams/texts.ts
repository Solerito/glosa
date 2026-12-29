// Las únicas palabras que llevan los grafos y sus formatos. Los nombres y firmas son los del código.
import type { DiagramGraph } from "../../model/output";
import { KINDS } from "../texts";

/** Lo que es una caja. */
export const BOX_TYPES: Record<DiagramGraph["nodes"][number]["type"], string> = {
  ...KINDS,
  module: "Módulo",
  package: "Paquete",
  folder: "Carpeta",
  part: "Parte",
  service: "Servicio",
  entity: "Tabla",
};

const counted = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`;

/** Cómo se llama cada diagrama y qué es una línea normal en él. */
export const DIAGRAM_KINDS: Record<DiagramGraph["kind"], { title: string; relation: string }> = {
  dependencies: { title: "Diagrama de dependencias", relation: "importa" },
  classes: { title: "Diagrama de clases", relation: "hereda o implementa" },
  calls: { title: "Diagrama de llamadas", relation: "llama a" },
  entities: {
    title: "Diagrama de entidades",
    relation: "relación; con una barra, uno; con pata de gallo, muchos",
  },
  architecture: { title: "Diagrama de arquitectura", relation: "importa" },
};

export const DIAGRAM_TEXTS = {
  empty: "El diagrama está vacío.",
  summary: (title: string, nodes: number, edges: number) =>
    `${title} con ${counted(nodes, "caja")} y ${counted(edges, "línea")}.`,
  omitted: (nodes: number, edges: number) => {
    const parts = [
      ...(nodes > 0 ? [counted(nodes, "caja")] : []),
      ...(edges > 0 ? [counted(edges, "línea")] : []),
    ];
    const verb = parts.length === 1 && nodes + edges === 1 ? "No se muestra" : "No se muestran";
    return `${verb} ${parts.join(" ni ")}.`;
  },
  possible: "posible",
  cycle: "en un ciclo",
  origin: "función de partida",
  originKey: "Doble borde: la función de partida.",
  weights: "×N: cuántas relaciones representa",
  withoutRows: "Sin las filas de las cajas: no caben en el límite de Mermaid.",
  shortNames: "Nombres acortados: no caben en el límite de Mermaid.",
  overLimit: (limit: number) =>
    `Supera el límite de ${limit} caracteres de Mermaid: puede que no se pinte.`,
  manyLines: (limit: number) =>
    `Con ${limit} líneas o más, las versiones de Mermaid anteriores a la 13 no lo pintan.`,
  unnamed: "(sin nombre)",
  numbered: (at: number) => `n.º ${at}`,
  inside: (count: number) => `${count} dentro`,
  /** Lo que se escribe en las líneas que no son la relación normal del grafo. */
  edgeWords: { implements: "implementa", instantiates: "crea" } as Record<string, string>,
  times: (count: number) => `×${count}`,
  moreMembers: (count: number) => `y ${count} más`,
  primaryKey: "PK",
  foreignKey: "FK",
  root: "Raíz del proyecto",
  services: "Servicios de Docker",
  languages: (ids: string[]) => `Lenguajes: ${ids.join(", ")}`,
  modules: (count: number) => `Módulos: ${count}`,
  endpoints: (count: number) => `Endpoints: ${count}`,
  tables: (count: number) => `Tablas: ${count}`,
};
