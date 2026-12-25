"use client";

import type { DiagramGraph } from "@glosa/engine";
import { type ReactNode, useMemo } from "react";
import { Button } from "../../components/button";
import { Go, MoreList } from "../../components/reference/parts";
import { formatNumber } from "../../components/screens/format";
import { useReveal } from "../../components/screens/use-reveal";
import { entryKey } from "../../navigation/fragment";
import { diagramTexts as texts } from "../../texts/es-diagrams";
import { referenceTexts } from "../../texts/es-reference";
import { groupOf, targetOf } from "./nodes";

type Node = DiagramGraph["nodes"][number];

const PAGE = 100;
/** Lo desplegado en cada entrada del historial: al volver, la página mide lo mismo. */
const shownByEntry = new WeakMap<DiagramGraph, Map<number, number>>();

const typeOf = ({ type, weight }: Node) =>
  `${texts.types[type]}${type === "folder" ? ` · ${texts.inside(weight)}` : ""}`;

/** Dónde está una caja, como lo cuenta el dibujo: su ruta, si hace falta, o su carpeta. */
type Where = (node: Node) => { lead?: string; name: string } | null;

/** El nombre de una caja; con documentación, es la forma de llegar a ella. */
function Name({
  node,
  where,
  onOpen,
}: {
  node: Node;
  where: Where;
  onOpen: (ref: string) => void;
}) {
  const { ref, label } = node;
  const target = targetOf(node);
  const place = where(node);
  const name = (
    <span className="font-mono text-sm [overflow-wrap:anywhere]" translate="no">
      {label}
    </span>
  );
  return (
    <>
      {ref === null || target === null ? (
        name
      ) : (
        <Go to={target} onFollow={() => onOpen(ref)}>
          {name}
        </Go>
      )}{" "}
      <span className="ml-1 text-faded text-sm">{typeOf(node)}</span>
      {/* Sube sobre el aire del enlace, que mide 44 px de alto. */}
      {place && (
        <span
          className={`${target ? "-mt-2 " : ""}diagram-place block text-faded text-sm [overflow-wrap:anywhere]`}
        >
          {place.lead && `${place.lead} `}
          <span translate="no">{place.name}</span>
        </span>
      )}
    </>
  );
}

export function DiagramTable({
  graph,
  onOpen,
}: {
  graph: DiagramGraph;
  onOpen: (ref: string) => void;
}): ReactNode {
  const { nodes, where, alone, filled } = useMemo(() => {
    const byId = new Map(graph.nodes.map((node) => [node.id, node]));
    const seen = new Set<string>();
    const twice = new Set<string>();
    for (const { label } of graph.nodes) {
      if (seen.has(label)) twice.add(label);
      seen.add(label);
    }
    const joined = new Set(graph.edges.flatMap(({ from, to }) => [from, to]));
    const group = groupOf(graph);
    const where: Where = (node) => {
      const { label, path } = node;
      return twice.has(label) && path !== null && path !== label ? { name: path } : group(node);
    };
    return {
      nodes: byId,
      where,
      alone: graph.nodes.filter(({ id }) => !joined.has(id)),
      filled: graph.nodes.filter(({ rows }) => rows.length > 0),
    };
  }, [graph]);

  const entry = entryKey();
  const { list, shown, left, more } = useReveal<HTMLTableSectionElement>(graph.edges.length, PAGE, {
    initial: shownByEntry.get(graph)?.get(entry),
    onShow: (count) => {
      const entries = shownByEntry.get(graph) ?? new Map<number, number>();
      shownByEntry.set(graph, entries.set(entry, count));
    },
  });

  const name = (id: string) => {
    const node = nodes.get(id);
    return node && <Name node={node} where={where} onOpen={onOpen} />;
  };
  /** A 360 px cada fila es un bloque, y cada dato dice cuál es. */
  const cell = (heading: string, content: ReactNode) => (
    <td>
      <span className="diagram-cell-name">{heading} </span>
      {content}
    </td>
  );

  return (
    <div className="space-y-6">
      {graph.edges.length === 0 ? (
        <p>{texts.noRelations}</p>
      ) : (
        <div className="space-y-3">
          <table className="diagram-table">
            <caption className="sr-only">{texts.relations}</caption>
            <thead>
              <tr>
                <th scope="col" className="w-[30%]">
                  {texts.from}
                </th>
                <th scope="col" className="w-[30%]">
                  {texts.to}
                </th>
                <th scope="col">{texts.kind}</th>
                <th scope="col">{texts.certainty}</th>
                <th scope="col">{texts.cycle}</th>
              </tr>
            </thead>
            <tbody ref={list}>
              {graph.edges.slice(0, shown).map((edge) => (
                <tr key={edge.id}>
                  {cell(texts.from, name(edge.from))}
                  {cell(texts.to, name(edge.to))}
                  {cell(
                    texts.kind,
                    [
                      texts.kinds[edge.kind] ?? edge.kind,
                      edge.label,
                      edge.weight > 1 ? texts.times(edge.weight) : null,
                    ]
                      .filter(Boolean)
                      .join(" "),
                  )}
                  {cell(
                    texts.certainty,
                    edge.confidence === "ambiguous" ? texts.possible : texts.sure,
                  )}
                  {cell(
                    texts.cycle,
                    edge.inCycle ? (
                      <strong className="text-minium">{texts.inCycle}</strong>
                    ) : (
                      texts.notInCycle
                    ),
                  )}
                </tr>
              ))}
            </tbody>
          </table>
          {left > 0 && <Button onClick={more}>{referenceTexts.more(formatNumber(left))}</Button>}
        </div>
      )}
      {alone.length > 0 && (
        <section className="space-y-2">
          <h2 className="font-semibold text-lg leading-7">{texts.isolated}</h2>
          <MoreList
            id="diagram-alone"
            items={alone}
            keyOf={(node) => node.id}
            className="divide-y divide-tint"
            render={(node) => (
              <div className="py-1">
                <Name node={node} where={where} onOpen={onOpen} />
              </div>
            )}
          />
        </section>
      )}
      {filled.length > 0 && (
        <section className="space-y-2">
          <h2 className="font-semibold text-lg leading-7">{texts.contents}</h2>
          <MoreList
            id="diagram-rows"
            items={filled}
            keyOf={(node) => node.id}
            className="divide-y divide-tint"
            render={(node) => (
              <div className="py-1">
                <Name node={node} where={where} onOpen={onOpen} />
                <p className="font-mono text-sm [overflow-wrap:anywhere]" translate="no">
                  {node.rows.join(", ")}
                </p>
              </div>
            )}
          />
        </section>
      )}
    </div>
  );
}
