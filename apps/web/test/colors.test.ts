import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const src = fileURLToPath(new URL("../src/", import.meta.url));
const css = readFileSync(`${src}app/globals.css`, "utf8");

const NAMES = ["paper", "leaf", "ink", "faded", "verdigris", "minium", "tint"] as const;
type Theme = Record<(typeof NAMES)[number], string>;

function tokens(block: string): Theme {
  const found = [...block.matchAll(/--color-(\w+):\s*(#[0-9a-f]{6});/g)];
  return Object.fromEntries(found.map(([, name, value]) => [name, value])) as Theme;
}

const darkStart = css.indexOf("@media (prefers-color-scheme: dark)");
const themes = {
  light: tokens(css.slice(0, darkStart)),
  dark: tokens(css.slice(darkStart)),
};

type Rgb = [number, number, number];

const linear = (hex: string): Rgb =>
  [1, 3, 5].map((at) => {
    const value = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  }) as Rgb;

const dot = (a: readonly number[], b: Rgb) => a.reduce((sum, v, i) => sum + v * (b[i] ?? 0), 0);
const luminance = (rgb: Rgb) => dot([0.2126, 0.7152, 0.0722], rgb);

function contrast(a: string, b: string): number {
  const [high = 0, low = 0] = [luminance(linear(a)), luminance(linear(b))].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
}

/** Machado y otros (2009), gravedad 1, sobre RGB lineal. */
const BLINDNESS = {
  protanopia: [
    [0.152286, 1.052583, -0.204868],
    [0.114503, 0.786281, 0.099216],
    [-0.003882, -0.048116, 1.051998],
  ],
  deuteranopia: [
    [0.367322, 0.860646, -0.227968],
    [0.280085, 0.672501, 0.047413],
    [-0.01182, 0.04294, 0.968881],
  ],
  tritanopia: [
    [1.255528, -0.076749, -0.178779],
    [-0.078411, 0.930809, 0.147602],
    [0.004733, 0.691367, 0.3039],
  ],
} as const;

const simulate = (matrix: readonly (readonly number[])[], rgb: Rgb): Rgb =>
  matrix.map((row) => Math.min(1, Math.max(0, dot(row, rgb)))) as Rgb;

function lab(rgb: Rgb): Rgb {
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const x = f(dot([0.4124, 0.3576, 0.1805], rgb) / 0.95047);
  const y = f(luminance(rgb));
  const z = f(dot([0.0193, 0.1192, 0.9505], rgb) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

/** Distancia CIE76 entre dos colores tal como los ve cada tipo de daltonismo, la menor. */
function worstDistance(a: string, b: string): number {
  return Math.min(
    ...Object.values(BLINDNESS).map((matrix) => {
      const first = lab(simulate(matrix, linear(a)));
      const second = lab(simulate(matrix, linear(b)));
      return Math.hypot(...first.map((value, i) => value - (second[i] ?? 0)));
    }),
  );
}

for (const [name, theme] of Object.entries(themes)) {
  describe(`${name} tokens`, () => {
    it("has the seven of them", () => {
      expect(Object.keys(theme).sort()).toEqual([...NAMES].sort());
    });

    it.each(["ink", "faded", "verdigris", "minium"] as const)("reads %s as text", (color) => {
      for (const background of ["paper", "leaf", "tint"] as const) {
        expect(contrast(theme[color], theme[background]), background).toBeGreaterThanOrEqual(4.5);
      }
    });

    it("reads the primary button, at rest and hovered", () => {
      expect(contrast(theme.paper, theme.ink)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(theme.paper, theme.faded)).toBeGreaterThanOrEqual(4.5);
    });

    it.each(["ink", "faded", "verdigris"] as const)("draws borders and braces in %s", (color) => {
      for (const background of ["paper", "leaf", "tint"] as const) {
        expect(contrast(theme[color], theme[background]), background).toBeGreaterThanOrEqual(3);
      }
    });

    it.each([
      ["ink", "verdigris"],
      ["ink", "minium"],
      ["verdigris", "minium"],
    ] as const)("keeps %s and %s apart with color blindness", (a, b) => {
      expect(worstDistance(theme[a], theme[b])).toBeGreaterThanOrEqual(15);
    });

    it("keeps chosen lines apart from the rest", () => {
      expect(worstDistance(theme.tint, theme.leaf)).toBeGreaterThanOrEqual(5);
    });
  });
}

it("cannot rely on color to tell a link from secondary text", () => {
  // Por eso los enlaces van subrayados.
  expect(worstDistance(themes.dark.verdigris, themes.dark.faded)).toBeLessThan(5);
});

const NAMED = `aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue
  blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson
  cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta
  darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray
  darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick
  floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey
  honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon
  lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink
  lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow
  lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple
  mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue
  mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid
  palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum
  powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen
  seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal
  thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen`
  .split(/\s+/)
  .join("|");

/**
 * Un nombre solo cuenta donde es un color: como valor de una propiedad o atributo de color, o en
 * una clase de Tailwind. En los textos, «tan» u «oro» no lo son.
 */
const namedColor = [
  // `color: red`, `border-left: 1px solid white`, `fill="navy"`, `style.background = "tan"`.
  `(?:color|background|border[\\w-]*|outline[\\w-]*|fill|stroke|shadow)\\s*[:=]\\s*[{]?\\s*["'\`]?[^;"'\`{}]*?(?<![\\w-])(?:${NAMED})(?![\\w-])`,
  // `text-[red]`, `bg-[color:white]`, `text-white`, `border-red-500`.
  `-\\[(?:color:)?(?:${NAMED})\\]`,
  `(?<![\\w-])(?:text|bg|border|fill|stroke|decoration|outline|ring)-(?:white|black|(?:${NAMED})-\\d{2,3})(?![\\w-])`,
].map((pattern) => new RegExp(pattern, "i"));

const hasNamedColor = (line: string) => namedColor.some((pattern) => pattern.test(line));

it.each([
  "color: red;",
  "  border-left: 4px solid White;",
  '<path fill="navy" />',
  'element.style.background = "tan";',
  'const style = { borderColor: "gold" };',
  'className="text-[red]"',
  'className="bg-white"',
  'className="hover:text-red-500"',
])("sees the named color in %s", (line) => {
  expect(hasNamedColor(line)).toBe(true);
});

it.each([
  "white-space: nowrap;",
  "color: var(--color-ink);",
  "outline: 2px solid var(--color-verdigris);",
  'stroke="currentColor"',
  'color: "Color",',
  'snow: "Un texto tan largo como el oro",',
  'className="whitespace-nowrap text-faded"',
  "background-color: transparent;",
])("sees no named color in %s", (line) => {
  expect(hasNamedColor(line)).toBe(false);
});

it("has no color outside the tokens", () => {
  const files = readdirSync(src, { recursive: true, encoding: "utf8" }).filter((file) =>
    /\.(tsx?|css)$/.test(file),
  );
  const loose =
    /#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})(?![\w-])|\b(?:rgba?|hsla?|oklch|oklab)\(/;
  const token = /^\s*--color-(?:\w+: #[0-9a-f]{6}|\*: initial);$/;
  const found = files.flatMap((file) =>
    readFileSync(src + file, "utf8")
      .split("\n")
      .filter((line) => (loose.test(line) || hasNamedColor(line)) && !token.test(line))
      .map((line) => `${file}: ${line.trim()}`),
  );

  expect(files.length).toBeGreaterThan(10);
  expect(found).toEqual([]);
});
