/**
 * Rueda, arrastre y dedos sobre el lienzo (R5 y R6). Los oyentes son nativos: hay que poder llamar a
 * `preventDefault`, y los de React para la rueda y el toque son pasivos.
 */
import { type RefObject, useEffect, useRef } from "react";

export interface Moves {
  zoom: (factor: number, at: { x: number; y: number }) => void;
  pan: (dx: number, dy: number) => void;
}

/** Lo que se puede temblar al pulsar sin que sea arrastrar. */
const DRAG_FROM = 4;
/** La rueda de un ratón da pasos de 100 o más: sin tope, cada uno triplicaría el tamaño. */
const MAX_WHEEL = 25;
const LINE = 16;

export function useGestures(target: RefObject<SVGSVGElement | null>, moves: Moves) {
  const latest = useRef(moves);
  latest.current = moves;
  /** El último pulsar acabó arrastrando: su clic no abre nada. */
  const dragged = useRef(false);
  /** Se está pulsando con ratón o dedo: el foco que llega así no mueve nada. */
  const pressed = useRef(false);

  useEffect(() => {
    const node = target.current;
    if (!node) return;
    const at = (clientX: number, clientY: number) => {
      const box = node.getBoundingClientRect();
      return { x: clientX - box.left, y: clientY - box.top };
    };

    function wheel(event: WheelEvent) {
      const unit = event.deltaMode === 1 ? LINE : 1;
      let dx = event.deltaX * unit;
      let dy = event.deltaY * unit;
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        const step = Math.max(-MAX_WHEEL, Math.min(MAX_WHEEL, dy));
        latest.current.zoom(Math.exp(-step / 100), at(event.clientX, event.clientY));
        return;
      }
      // Sin el foco dentro, la rueda sigue bajando la página.
      if (!node?.contains(document.activeElement)) return;
      event.preventDefault();
      if (event.shiftKey && dx === 0) [dx, dy] = [dy, 0];
      latest.current.pan(-dx, -dy);
    }

    let from: { x: number; y: number; id: number } | null = null;
    function down(event: PointerEvent) {
      dragged.current = false;
      // Con un dedo se desplaza la página, y el navegador se encarga.
      if (event.pointerType === "touch" || event.button !== 0) return;
      from = { x: event.clientX, y: event.clientY, id: event.pointerId };
    }
    function move(event: PointerEvent) {
      if (!from || event.pointerId !== from.id) return;
      // Soltado fuera antes de empezar a arrastrar.
      if (event.buttons === 0) return up();
      const dx = event.clientX - from.x;
      const dy = event.clientY - from.y;
      if (!dragged.current) {
        if (Math.hypot(dx, dy) <= DRAG_FROM) return;
        dragged.current = true;
        // Solo al arrastrar: capturar antes se llevaría el clic de la caja.
        node?.setPointerCapture?.(from.id);
        node?.setAttribute("data-dragging", "");
      }
      latest.current.pan(dx, dy);
      from = { x: event.clientX, y: event.clientY, id: from.id };
    }
    function up() {
      from = null;
      node?.removeAttribute("data-dragging");
    }

    // También el que sigue a un toque, justo antes del foco.
    function press() {
      pressed.current = true;
    }
    function release() {
      pressed.current = false;
    }

    let fingers: { x: number; y: number; apart: number } | null = null;
    const two = ({ touches }: TouchEvent) => {
      const [a, b] = [touches[0], touches[1]];
      if (!a || !b) return null;
      const middle = at((a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2);
      return { ...middle, apart: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) };
    };
    function touch(event: TouchEvent) {
      fingers = two(event);
      // Dos dedos no son un toque sobre una caja.
      if (fingers) dragged.current = true;
    }
    function touchMove(event: TouchEvent) {
      const now = two(event);
      if (!now) return;
      event.preventDefault();
      if (fingers) {
        if (fingers.apart > 0) latest.current.zoom(now.apart / fingers.apart, now);
        latest.current.pan(now.x - fingers.x, now.y - fingers.y);
      }
      fingers = now;
    }

    // Safari da así el pellizco del trackpad; con dedos ya lo llevan los toques.
    let scale = 1;
    function gesture(event: Event) {
      event.preventDefault();
      const { scale: now, clientX, clientY } = event as Event & Record<string, number>;
      if (event.type === "gesturechange" && !fingers && now) {
        latest.current.zoom(now / scale, at(clientX ?? 0, clientY ?? 0));
      }
      scale = now ?? 1;
    }

    /** `passive: false` solo donde se llama a `preventDefault`. */
    const listen = (type: string, listener: (event: never) => void, passive = true) => {
      node.addEventListener(type, listener as EventListener, { passive });
      return () => node.removeEventListener(type, listener as EventListener);
    };
    const off = [
      listen("wheel", wheel, false),
      listen("pointerdown", down),
      listen("pointermove", move),
      listen("pointerup", up),
      listen("pointercancel", up),
      listen("mousedown", press),
      listen("touchstart", touch),
      listen("touchmove", touchMove, false),
      listen("touchend", touch),
      listen("touchcancel", touch),
      listen("gesturestart", gesture, false),
      listen("gesturechange", gesture, false),
    ];
    window.addEventListener("pointerup", up);
    window.addEventListener("mouseup", release);
    return () => {
      for (const stop of off) stop();
      window.removeEventListener("pointerup", up);
      window.removeEventListener("mouseup", release);
    };
  }, [target]);

  return { dragged, pressed };
}
