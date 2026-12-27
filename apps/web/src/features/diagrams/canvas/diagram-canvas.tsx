"use client";

import {
  type DiagramGraph,
  type DiagramLayout,
  type DiagramScene,
  diagramScene,
  fitLabel,
} from "@glosa/engine";
import {
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Button } from "../../../components/button";
import { entryKey, routeHref, type Target } from "../../../navigation/fragment";
import { diagramTexts as texts } from "../../../texts/es-diagrams";
import { groupOf, isFolder, targetOf } from "../nodes";
import { recall, remember } from "./memory";
import { isDirection, nearest, readingOrder } from "./navigate";
import { Box, Edge, EdgeLabel, Frame, Legend, type Tone } from "./parts";
import { useGestures } from "./use-gestures";
import {
  centreView,
  clampView,
  fitView,
  type Rect,
  revealView,
  type Size,
  START_SCALE,
  startView,
  unionOf,
  type View,
  viewAt,
  viewCentre,
  zoomAt,
} from "./view";

const ZOOM_STEP = 1.25;
const PAN_STEP = 60;

interface Item {
  id: string;
  rect: Rect;
  name: string;
  /** `null`: no lleva documentación. */
  ref: string | null;
  /** Su dirección, para abrirla en otra pestaña. */
  target: Target | null;
  /** El grupo que abre o cierra. */
  group: string | null;
}

/** Lo que se oculta ya lo dice la pantalla, con o sin dibujo: la leyenda no lo repite. */
const NOTHING_HIDDEN = { nodes: 0, edges: 0 };

/** Las cajas y, detrás, las cabeceras de los grupos abiertos; y quién está unido con quién. */
function read(
  graph: DiagramGraph,
  layout: DiagramLayout,
  scene: DiagramScene,
  origin: string | null,
) {
  // La arquitectura no abre ni cierra sus grupos.
  const foldable = graph.kind !== "architecture";
  const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
  const counts = new Map(graph.nodes.map(({ id }) => [id, { into: 0, out: 0, cycle: false }]));
  for (const { from, to, inCycle } of graph.edges) {
    const source = counts.get(from);
    const target = counts.get(to);
    if (source) {
      source.out += 1;
      source.cycle ||= inCycle;
    }
    if (target) {
      target.into += 1;
      target.cycle ||= inCycle;
    }
  }
  const closed = new Set(graph.groups.filter(({ collapsed }) => collapsed).map(({ id }) => id));
  const placeOf = groupOf(graph);
  const items: Item[] = scene.nodes.map((box) => {
    const node = nodes.get(box.id);
    const { into, out, cycle } = counts.get(box.id) ?? { into: 0, out: 0, cycle: false };
    const isGroup = closed.has(box.id);
    // La ruta, si es la que distingue dos cajas con el mismo nombre.
    const path = box.texts.some(({ role }) => role === "path") ? (node?.path ?? null) : null;
    // La carpeta, que en el dibujo es el marco. Con la ruta delante ya está dicha.
    const found = node && path === null ? placeOf(node) : null;
    // El nombre empieza por lo que se ve, tal cual (quien manda por voz lo dice así), y si algo se
    // ha cortado con «…», sigue entero.
    const seen = box.texts.map(({ text }) => text).join(" ");
    const cut = [node?.label, path, ...(node?.rows ?? [])].filter(
      (one) => one && fitLabel(one) !== one,
    );
    const name = texts.box(
      cut.length > 0 ? `${seen}. ${texts.whole} ${cut.join(", ")}` : seen,
      found ? `${found.lead} ${found.name}` : "",
      into,
      out,
      cycle,
    );
    return {
      id: box.id,
      rect: box,
      name: box.id === origin ? `${name} ${texts.origin}` : name,
      ref: node?.ref ?? null,
      target: node ? targetOf(node) : null,
      group: isGroup && foldable ? box.id : null,
    };
  });
  const boxes = items.length;
  const open = scene.groups.filter(({ id }) => !closed.has(id));
  for (const group of open) {
    const label = graph.groups.find(({ id }) => id === group.id)?.label ?? "";
    items.push({
      id: group.id,
      rect: { ...group, height: 38 },
      name: isFolder(group.id) ? texts.folderName(label) : label,
      ref: null,
      target: null,
      group: foldable && isFolder(group.id) ? group.id : null,
    });
  }

  const at = new Map(items.slice(0, boxes).map(({ id }, i) => [id, i]));
  const near = items.map(() => new Set<number>());
  /** Las dos cajas de cada línea. */
  const ends = new Map<string, [number, number]>();
  for (const { id, from, to } of graph.edges) {
    const a = at.get(from);
    const b = at.get(to);
    if (a === undefined || b === undefined) continue;
    ends.set(id, [a, b]);
    if (a === b) continue;
    near[a]?.add(b);
    near[b]?.add(a);
  }

  const rects = items.map(({ rect }) => rect);
  const order = readingOrder(rects);
  const first = order.find((i) => i < boxes) ?? 0;
  /** La caja con más relaciones: donde se empieza si no cabe todo. */
  let busiest = first;
  for (const i of order) {
    if (i < boxes && (near[i]?.size ?? 0) > (near[busiest]?.size ?? 0)) busiest = i;
  }

  // Lo que ocupa el dibujo, sin la leyenda, que aquí va fuera. Un texto largo puede salirse.
  let left = 0;
  let right = layout.width;
  for (const { label } of scene.edges) {
    if (!label) continue;
    left = Math.min(left, label.box.x);
    right = Math.max(right, label.box.x + label.box.width);
  }
  return { items, boxes, open, near, ends, rects, order, first, busiest, left, right };
}

const itemOf = (target: EventTarget | null): number | null => {
  const found = (target as Element | null)?.closest?.("[data-item]");
  return found ? Number(found.getAttribute("data-item")) : null;
};

export function DiagramCanvas({
  graph,
  layout,
  label,
  onOpen,
  onToggleGroup,
  highlight = null,
  highlightScroll,
  origin = null,
  children,
}: {
  graph: DiagramGraph;
  layout: DiagramLayout;
  label: string;
  onOpen: (ref: string) => void;
  onToggleGroup: (groupId: string) => void;
  /** Las cajas de un ciclo elegido en la lista: el resto se atenúa. */
  highlight?: ReadonlySet<string> | null;
  /** Lo pone quien acaba de elegir el ciclo: solo entonces se baja hasta el lienzo. */
  highlightScroll?: { current: boolean };
  /** La caja de la que parten las llamadas. */
  origin?: string | null;
  /** Lo que va en la misma fila que los controles de tamaño. */
  children?: ReactNode;
}): ReactNode {
  const scene = useMemo(
    () => diagramScene({ ...graph, omitted: NOTHING_HIDDEN }, layout),
    [graph, layout],
  );
  const model = useMemo(() => read(graph, layout, scene, origin), [graph, layout, scene, origin]);
  const { items, near, ends, rects, order, first } = model;
  const bounds = useMemo<Rect>(
    () => ({ x: model.left, y: 0, width: model.right - model.left, height: layout.height }),
    [model, layout],
  );
  const help = useId();

  // La caja se recuerda por su `id`: con otro grafo, su posición es otra o ya no está.
  const [chosen, setChosen] = useState(() => recall(layout, entryKey())?.box ?? null);
  const chosenAt = items.findIndex(({ id }) => id === chosen);
  const current = chosenAt < 0 ? first : chosenAt;
  const [hovered, setHovered] = useState<number | null>(null);
  const [focused, setFocused] = useState(false);

  const svg = useRef<SVGSVGElement>(null);
  const world = useRef<SVGGElement>(null);
  const percent = useRef<HTMLSpanElement>(null);
  const view = useRef<View>({ k: 1, x: 0, y: 0 });
  const size = useRef<Size>({ width: 640, height: 480 });
  const box = useRef<string | null>(null);
  /** Se fue de la pantalla desde una caja: al volver la recibe. */
  const [returning] = useState(() => recall(layout, entryKey())?.focused ?? false);
  /** El foco está en una caja, o lo estaba al irse. */
  const inside = useRef(returning);
  /** Se le está devolviendo el foco: el lienzo ya está como se dejó. */
  const restoring = useRef(false);
  /** La caja desde la que se pulsó Mayús: con ella pulsada se recorren sus vecinas. */
  const anchor = useRef<number | null>(null);

  function save() {
    const { x, y } = viewCentre(view.current, size.current);
    remember(layout, entryKey(), {
      box: box.current,
      k: view.current.k,
      x,
      y,
      focused: inside.current,
    });
  }

  // Solo cambia la transformación: las cajas no se vuelven a pintar (R8).
  function apply(next: View) {
    const { k, x, y } = clampView(next, bounds, size.current);
    view.current = { k, x, y };
    world.current?.setAttribute("transform", `translate(${x} ${y}) scale(${k})`);
    if (percent.current) percent.current.textContent = texts.percent(k);
    save();
  }

  const middle = () => ({ x: size.current.width / 2, y: size.current.height / 2 });
  const zoom = (factor: number, at = middle()) => apply(zoomAt(view.current, factor, at));
  const pan = (dx: number, dy: number) =>
    apply({ ...view.current, x: view.current.x + dx, y: view.current.y + dy });
  const reveal = (at: number) => {
    const rect = rects[at];
    if (rect) apply(revealView(view.current, rect, size.current));
  };

  const { dragged, pressed } = useGestures(svg, { zoom, pan });

  const node = (at: number) => svg.current?.querySelector<SVGGElement>(`[data-item="${at}"]`);
  const focus = (at: number) => node(at)?.focus({ preventScroll: true });
  /** Que la caja se vea entera: en el lienzo y, si este asoma a medias, en la ventana (R11). */
  const show = (at: number) => {
    reveal(at);
    node(at)?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  };

  const measure = () => {
    const found = svg.current?.getBoundingClientRect();
    return found?.width && found.height
      ? { width: found.width, height: found.height }
      : size.current;
  };

  // Antes de pintar: que no se vea un instante sin encajar.
  // biome-ignore lint/correctness/useExhaustiveDependencies: una vez por colocación.
  useLayoutEffect(() => {
    // El alto lo pone la hoja de estilos, con estas medidas del dibujo y el ancho que tenga.
    const style = svg.current?.style;
    style?.setProperty("--dg-low", `${bounds.height * START_SCALE}px`);
    style?.setProperty("--dg-high", `${bounds.height}px`);
    style?.setProperty("--dg-ratio", String(bounds.height / bounds.width));
    size.current = measure();
    box.current = items[current]?.id ?? null;
    anchor.current = null;
    setHovered(null);
    const seen = recall(layout, entryKey());
    apply(
      seen
        ? viewAt(seen, seen.k, size.current)
        : startView(bounds, size.current, rects[model.busiest]),
    );
    // Con otro grafo, la caja en la que se estaba sigue a la vista.
    if (!seen && chosenAt >= 0) reveal(chosenAt);
    // Con otro grafo y el foco dentro, la caja que sigue lo conserva.
    if (focused) {
      focus(current);
      reveal(current);
    }
  }, [layout]);

  // Al volver de la documentación de una caja, el foco vuelve a ella. Después del título, que se lo
  // lleva al aparecer.
  // biome-ignore lint/correctness/useExhaustiveDependencies: una vez, al aparecer.
  useEffect(() => {
    // Si ya se ha puesto en alguna antes de llegar aquí, no se le quita.
    if (!returning || svg.current?.contains(document.activeElement)) return;
    restoring.current = true;
    focus(current);
    restoring.current = false;
  }, []);

  // Al girar el móvil o cambiar la ventana se conserva el centro.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `apply` solo usa referencias y `bounds`.
  useEffect(() => {
    if (!svg.current || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      const next = measure();
      const before = size.current;
      if (next.width === before.width && next.height === before.height) return;
      const centre = viewCentre(view.current, before);
      size.current = next;
      apply(viewAt(centre, view.current.k, next));
      // La caja con foco se sigue viendo entera (R11).
      const focusedAt = itemOf(document.activeElement);
      if (focusedAt !== null && svg.current?.contains(document.activeElement)) reveal(focusedAt);
    });
    observer.observe(svg.current);
    return () => observer.disconnect();
  }, [bounds]);

  function activate(at: number) {
    const item = items[at];
    if (!item) return;
    reveal(at);
    if (item.group !== null) return onToggleGroup(item.group);
    if (item.ref === null) return;
    // Aunque el navegador no le haya dado el foco al pulsarla.
    inside.current = true;
    box.current = item.id;
    setChosen(item.id);
    save();
    onOpen(item.ref);
  }

  function keyDown(event: KeyboardEvent) {
    const { key, shiftKey, ctrlKey } = event;
    // Con Cmd decide el navegador: en Mac, Cmd y flecha es «Atrás».
    if (event.altKey || event.metaKey) return;
    // Con el foco en el fondo, las teclas parten de la última caja.
    const at = itemOf(event.target) ?? current;
    if (isDirection(key)) {
      event.preventDefault();
      if (ctrlKey) {
        const step = key === "ArrowRight" || key === "ArrowDown" ? -PAN_STEP : PAN_STEP;
        const isAcross = key === "ArrowLeft" || key === "ArrowRight";
        return pan(isAcross ? step : 0, isAcross ? 0 : step);
      }
      if (itemOf(event.target) === null) return focus(current);
      let among: Iterable<number> = order;
      if (shiftKey) {
        const from = anchor.current ?? at;
        anchor.current = from;
        among = [from, ...(near[from] ?? [])];
      }
      const next = nearest(rects, at, key, among);
      if (next !== null) focus(next);
      return;
    }
    // Con Ctrl, ampliar es cosa del navegador.
    if (ctrlKey) return;
    if (key === "Home" || key === "End") {
      event.preventDefault();
      const next = key === "Home" ? order[0] : order.at(-1);
      if (next !== undefined) focus(next);
    } else if (key === "+" || key === "-" || key === "0") {
      event.preventDefault();
      if (key === "0") apply(fitView(bounds, size.current));
      else zoom(key === "+" ? ZOOM_STEP : 1 / ZOOM_STEP);
      if (itemOf(event.target) !== null) show(at);
    } else if (key === "Enter" || key === " ") {
      const item = itemOf(event.target);
      if (item === null) return;
      event.preventDefault();
      // Un enlace solo se sigue con Intro.
      if (key === " " && items[item]?.group === null) return;
      activate(item);
    }
  }

  function focusIn(event: FocusEvent) {
    const at = itemOf(event.target);
    // En el fondo no hay nada que destacar.
    setFocused(at !== null);
    inside.current = at !== null;
    if (at === null) return save();
    const id = items[at]?.id ?? null;
    setChosen(id);
    box.current = id;
    // Lo que se pulsa no se mueve bajo el puntero.
    if (pressed.current || restoring.current) save();
    else show(at);
  }

  // Las cajas del ciclo elegido, juntas en el centro.
  // biome-ignore lint/correctness/useExhaustiveDependencies: al elegir otro o cambiar el dibujo.
  useEffect(() => {
    if (!highlight) return;
    const chosenNow = highlightScroll?.current ?? false;
    if (highlightScroll) highlightScroll.current = false;
    // Con el foco en una caja, redibujar no se la lleva de la vista.
    if (!chosenNow && svg.current?.contains(document.activeElement)) return;
    const found = rects.filter((_, i) => highlight.has(items[i]?.id ?? ""));
    if (found.length === 0) return;
    apply(centreView(view.current, unionOf(found), size.current));
    if (chosenNow) svg.current?.scrollIntoView?.({ block: "nearest" });
  }, [highlight, layout]);

  const active = hovered ?? (focused ? current : null);
  const toneOf = (at: number): Tone => {
    if (active === null || active >= model.boxes) {
      if (!highlight) return "plain";
      return highlight.has(items[at]?.id ?? "") ? "near" : "dim";
    }
    if (at === active) return "active";
    return near[active]?.has(at) ? "near" : "dim";
  };
  const edgeTone = (id: string): Tone => {
    if (active === null || active >= model.boxes) {
      if (!highlight) return "plain";
      const [a = -1, b = -1] = ends.get(id) ?? [];
      const inside = highlight.has(items[a]?.id ?? "") && highlight.has(items[b]?.id ?? "");
      return inside ? "active" : "dim";
    }
    return ends.get(id)?.includes(active) ? "active" : "dim";
  };

  return (
    <div className="space-y-2">
      <div className="diagram-column flex flex-wrap items-center gap-x-6 gap-y-2">
        {children}
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={() => zoom(1 / ZOOM_STEP)} aria-label={texts.zoomOut}>
            <span aria-hidden="true">−</span>
          </Button>
          <span className="min-w-16 text-center tabular-nums">
            <span className="sr-only">{texts.size} </span>
            <span ref={percent} data-percent />
          </span>
          <Button onClick={() => zoom(ZOOM_STEP)} aria-label={texts.zoomIn}>
            <span aria-hidden="true">+</span>
          </Button>
          <Button onClick={() => apply(fitView(bounds, size.current))}>{texts.fit}</Button>
        </div>
      </div>
      {/* Lo de dentro son nombres del código. */}
      <div className="diagram-drawing" translate="no">
        {/* biome-ignore lint/a11y/useSemanticElements: un `svg` no puede ser un `fieldset`. */}
        <svg
          ref={svg}
          role="group"
          aria-label={label}
          aria-describedby={help}
          tabIndex={-1}
          className="dg-canvas"
          onKeyDown={keyDown}
          onKeyUp={(event: KeyboardEvent) => {
            if (event.key === "Shift") anchor.current = null;
          }}
          onFocus={focusIn}
          onBlur={(event: FocusEvent) => {
            if (event.currentTarget.contains(event.relatedTarget)) return;
            anchor.current = null;
            // Al cambiar de ventana el foco sigue donde estaba.
            if (event.currentTarget.contains(document.activeElement)) return;
            setFocused(false);
            inside.current = false;
            save();
          }}
          onClick={(event: MouseEvent) => {
            const at = itemOf(event.target);
            if (at === null || dragged.current) return;
            const target = items[at]?.target;
            // Como en cualquier enlace, con `Ctrl` o `Cmd`, en otra pestaña.
            if (target && (event.ctrlKey || event.metaKey)) {
              window.open(routeHref(target), "_blank", "noopener");
            } else activate(at);
          }}
          onPointerOver={(event: PointerEvent) => {
            if (event.pointerType !== "touch") setHovered(itemOf(event.target));
          }}
          onPointerLeave={() => setHovered(null)}
        >
          <g ref={world}>
            {model.open.map((group, i) => (
              <Frame
                key={group.id}
                group={group}
                index={model.boxes + i}
                name={items[model.boxes + i]?.name ?? ""}
                toggles={Boolean(items[model.boxes + i]?.group)}
                isCurrent={current === model.boxes + i}
              />
            ))}
            {/* biome-ignore lint/a11y/noAriaHiddenOnFocusable: un `g` sin `tabindex` no recibe el foco. */}
            <g aria-hidden="true">
              {scene.edges.map((edge) => (
                <Edge key={edge.id} edge={edge} tone={edgeTone(edge.id)} />
              ))}
            </g>
            {scene.nodes.map((one, i) => (
              <Box
                key={one.id}
                box={one}
                index={i}
                name={items[i]?.name ?? ""}
                opens={items[i]?.group ? "group" : items[i]?.ref ? "doc" : "nothing"}
                tone={toneOf(i)}
                isCurrent={current === i}
                isOrigin={one.id === origin}
              />
            ))}
            {/* biome-ignore lint/a11y/noAriaHiddenOnFocusable: un `g` sin `tabindex` no recibe el foco. */}
            <g aria-hidden="true">
              {scene.edges.map(
                (edge) => edge.label && <EdgeLabel key={edge.id} label={edge.label} />,
              )}
            </g>
          </g>
        </svg>
      </div>
      <div className="diagram-column space-y-2">
        <Legend
          label={texts.legend}
          keys={scene.legend}
          origin={items.some(({ id }) => id === origin) ? texts.originKey : null}
        />
        {/* Según con qué se apunte, sin preguntarlo desde JavaScript (R14b). */}
        <p id={help} className="max-w-prose text-faded text-sm">
          <span className="pointer-coarse:hidden">{texts.help}</span>
          <span className="hidden pointer-coarse:inline">
            {texts.touchHelp(items.some(({ target, group }) => target !== null && group === null))}
          </span>
        </p>
      </div>
    </div>
  );
}
