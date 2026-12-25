/**
 * El PNG se pinta en un `canvas` leyendo el SVG que escribe el motor: así los dos son iguales y los
 * colores no se repiten. Pasar por un `<img>` lo prohíbe la CSP (`img-src 'self'`), y así no hay
 * nada que cargar.
 */
export const MAX_SIDE = 8192;
export const MAX_PIXELS = 32_000_000;
const SCALE = 2;

export type Theme = "light" | "dark";

export function pngSize(width: number, height: number) {
  const scale = Math.min(
    SCALE,
    MAX_SIDE / width,
    MAX_SIDE / height,
    Math.sqrt(MAX_PIXELS / (width * height)),
  );
  return {
    scale,
    width: Math.max(1, Math.floor(width * scale)),
    height: Math.max(1, Math.floor(height * scale)),
    reduced: scale < SCALE,
  };
}

const number = (element: Element, name: string) => Number(element.getAttribute(name) ?? 0);

/** Lo que `paint` sabe pintar: cada elemento y sus atributos. `title` y `desc` no se pintan. */
const PAINTED: Readonly<Record<string, readonly string[]>> = {
  svg: ["x", "y", "width", "height", "viewBox"],
  g: [],
  title: [],
  desc: [],
  rect: ["x", "y", "width", "height", "rx", "fill", "stroke"],
  path: ["d", "fill", "stroke", "stroke-width", "stroke-dasharray"],
  text: ["x", "y", "font-size", "font-weight", "text-anchor", "fill"],
};
const ROOT = ["xmlns", "width", "height", "viewBox", "role", "font-family"];

/** Lo que `paint` no sabe de un atributo, además de su nombre. */
const VALUES: Readonly<Record<string, (element: Element, value: string) => boolean>> = {
  "font-weight": (_, value) => value === "bold",
  "text-anchor": (_, value) => value === "middle",
  // Un `svg` interior solo recorta: con otra `viewBox` movería o escalaría lo suyo.
  viewBox: (element, value) =>
    value === ["x", "y", "width", "height"].map((name) => element.getAttribute(name)).join(" "),
};

/**
 * Lo primero de un SVG que se pintaría mal o no se pintaría; `null`: todo se sabe pintar. Si el motor
 * escribe algo nuevo, el PNG falla en lugar de salir distinto sin decirlo.
 */
export function unpaintable(root: Element): string | null {
  const pending = [...root.children];
  for (const { name } of root.attributes) if (!ROOT.includes(name)) return `svg ${name}`;
  for (let element = pending.pop(); element; element = pending.pop()) {
    const { localName } = element;
    const known = Object.hasOwn(PAINTED, localName) ? PAINTED[localName] : undefined;
    if (!known) return localName;
    for (const { name, value } of element.attributes) {
      if (!known.includes(name)) return `${localName} ${name}`;
      if (VALUES[name]?.(element, value) === false) return `${localName} ${name}=${value}`;
    }
    pending.push(...element.children);
  }
  return null;
}

/** Solo lo que escribe `renderSvg`: `rect`, `path`, `text`, `g` y un `svg` que recorta. */
export function paint(context: CanvasRenderingContext2D, element: Element): void {
  const fill = element.getAttribute("fill");
  const stroke = element.getAttribute("stroke");
  const draw = (path: Path2D) => {
    // Sin `fill`, un trazado de SVG va relleno; aquí siempre lo dice.
    if (fill && fill !== "none") {
      context.fillStyle = fill;
      context.fill(path);
    }
    if (stroke) {
      context.strokeStyle = stroke;
      context.lineWidth = number(element, "stroke-width") || 1;
      const dashes = element.getAttribute("stroke-dasharray");
      context.setLineDash(dashes ? dashes.split(" ").map(Number) : []);
      context.stroke(path);
    }
  };
  switch (element.localName) {
    case "rect": {
      const path = new Path2D();
      const [x, y] = [number(element, "x"), number(element, "y")];
      const [width, height] = [number(element, "width"), number(element, "height")];
      path.roundRect(x, y, width, height, number(element, "rx"));
      draw(path);
      return;
    }
    case "path":
      draw(new Path2D(element.getAttribute("d") ?? ""));
      return;
    case "text": {
      const bold = element.getAttribute("font-weight") === "bold" ? "bold " : "";
      context.font = `${bold}${number(element, "font-size")}px monospace`;
      context.textAlign = element.getAttribute("text-anchor") === "middle" ? "center" : "start";
      context.fillStyle = fill ?? "";
      context.fillText(element.textContent ?? "", number(element, "x"), number(element, "y"));
      return;
    }
    case "g":
      for (const child of element.children) paint(context, child);
      return;
    case "svg": {
      context.save();
      context.beginPath();
      context.rect(
        number(element, "x"),
        number(element, "y"),
        number(element, "width"),
        number(element, "height"),
      );
      context.clip();
      for (const child of element.children) paint(context, child);
      context.restore();
      return;
    }
  }
}

export interface Png {
  bytes: Uint8Array;
  width: number;
  height: number;
  scale: number;
  reduced: boolean;
}

/** Lanza si el navegador no puede con él. */
export async function drawPng(svg: string): Promise<Png> {
  const parsed = new DOMParser().parseFromString(svg, "image/svg+xml");
  const root = parsed.documentElement;
  // El error de lectura puede venir dentro de un `svg` que parece bueno.
  if (parsed.getElementsByTagName("parsererror").length > 0 || root.localName !== "svg") {
    throw new Error("svg");
  }
  if (unpaintable(root) !== null) throw new Error("svg");
  const [left = 0, , across = 0, down = 0] = (root.getAttribute("viewBox") ?? "")
    .split(" ")
    .map(Number);
  const size = pngSize(across, down);
  const canvas = document.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  try {
    const context = canvas.getContext("2d");
    if (!context) throw new Error("canvas");
    context.scale(size.scale, size.scale);
    context.translate(-left, 0);
    for (const child of root.children) paint(context, child);
    // Por encima de lo que admite (Safari de iOS), el lienzo no pinta y no lo dice. Ahí va el fondo.
    if (context.getImageData(0, 0, 1, 1).data[3] === 0) throw new Error("canvas");
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob) throw new Error("canvas");
    return { bytes: new Uint8Array(await blob.arrayBuffer()), ...size };
  } finally {
    // La memoria del `canvas` se suelta ya.
    canvas.width = canvas.height = 0;
  }
}
