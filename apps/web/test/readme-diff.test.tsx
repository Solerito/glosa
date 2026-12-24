// @vitest-environment happy-dom
/** Diferencias con el README existente (2.4): unir, elegir, comparar y guardar. */
import {
  buildReadme,
  mergeReadme,
  type ProjectModel,
  renderMerge,
  renderReadme,
  type StoredProject,
} from "@glosa/engine";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { diffLines } from "diff";
import * as fc from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";
import { compareTexts, foldLines } from "../src/features/readme/diff/compare";
import { DiffView } from "../src/features/readme/diff/diff-view";
import { findReadme } from "../src/features/readme/diff/existing";
import { type Build, defaultDraft, parseDraft } from "../src/features/readme/draft";
import { createReadmeSession, loadSession, SETTLED_MS } from "../src/features/readme/session";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const missing = { status: "missing", lookedIn: [] };
const facts = (more: object = {}) =>
  new Proxy(more, { get: (target, key) => (target as never)[key] ?? missing });
const model = (more: object = {}) =>
  ({
    name: "demo",
    files: [],
    modules: [],
    symbols: [],
    relations: [],
    endpoints: [],
    entities: [],
    diagnostics: [],
    facts: facts(more),
  }) as unknown as ProjectModel;
const build: Build = (template) => buildReadme(model(), template).sections;
const known = build("complete").map(({ id }) => id);

function open(text: string, stored?: unknown) {
  const save = vi.fn(async (_id: string, _draft: unknown) => true);
  const session = createReadmeSession(
    build,
    renderReadme,
    { read: async () => stored, save },
    () => true,
    {
      existing: { status: "read", path: "README.md", text, hasSecret: false, hasBadBytes: false },
      merge: mergeReadme,
      render: renderMerge,
    },
  );
  return { session, save };
}

const BOM = "\uFEFF";
const EOL = /^(?:\r\n|\r|\n|<!-- -->)*$/;

/**
 * El juez: el resultado, quitando los textos añadidos y algunos saltos a sus lados, tiene que ser el
 * original entero. No usa nada del motor.
 */
function isOriginalPlus(original: string, result: string, added: string[]): boolean {
  const segments: string[] = [];
  let from = 0;
  for (const text of added) {
    const at = result.indexOf(text, from);
    if (at < 0) return false;
    segments.push(result.slice(from, at));
    from = at + text.length;
  }
  segments.push(result.slice(from));
  if (added.length === 0) return result === original;

  let positions = new Set([0]);
  segments.forEach((segment, index) => {
    const next = new Set<number>();
    for (let start = 0; start <= (index === 0 ? 0 : segment.length); start += 1) {
      if (!EOL.test(segment.slice(0, start))) continue;
      for (let end = start; end <= segment.length; end += 1) {
        if (!EOL.test(segment.slice(end))) continue;
        const part = segment.slice(start, end);
        for (const position of positions) {
          if (original.startsWith(part, position)) next.add(position + part.length);
        }
      }
    }
    positions = next;
  });
  return positions.has(original.length);
}

const LINES = [
  "# Mi proyecto",
  "## Instalación",
  "## Uso",
  "### Con Docker",
  "## Licencia",
  "## Otra cosa mía",
  "Texto escrito a mano.  ",
  "- una lista",
  "  con sangría",
  "```sh",
  "```",
  "<!-- nota",
  "-->",
  "<details>",
  "Título",
  "===",
  "",
  "",
  "\t",
  "---",
];
const readme = fc
  .record({
    bom: fc.boolean(),
    eol: fc.constantFrom("\n", "\r\n"),
    lines: fc.array(fc.constantFrom(...LINES), { maxLength: 14 }),
    end: fc.boolean(),
  })
  .map(({ bom, eol, lines, end }) => `${bom ? BOM : ""}${lines.join(eol)}${end ? eol : ""}`);

describe("result", () => {
  it("R12 keeps every character of yours with the default choices", async () => {
    // Sin datos en el modelo no se añadiría nada: se escriben a mano, y así cuentan.
    const written = fc.subarray(["intro", "install", "usage", "license"] as const);
    let additions = 0;
    await fc.assert(
      fc.asyncProperty(readme, written, async (text, ids) => {
        const { session } = open(text);
        for (const id of ids) session.write(id, `## Glosa ${id}\n\nAñadido ${id}.`);
        const eol = /\r\n|\r|\n/.exec(text)?.[0] ?? "\n";
        const result = session.result();
        const added = session
          .entries()
          .filter((entry) => entry.generated && entry.choice !== "existing")
          .map((entry) => entry.generated?.markdown.replaceAll("\n", eol) ?? "");
        additions += added.length;
        expect(isOriginalPlus(text, result, added)).toBe(true);
        expect(result.startsWith(BOM)).toBe(text.startsWith(BOM));
      }),
      { numRuns: 300 },
    );
    expect(additions).toBeGreaterThan(100);
  });

  it("R12 the judge fails when a character of yours changes", () => {
    expect(isOriginalPlus("a\r\nb", "a\r\nb\r\n\r\nX\r\n", ["X"])).toBe(true);
    expect(isOriginalPlus("a\r\nb", "a\nb\r\n\r\nX\r\n", ["X"])).toBe(false);
    expect(isOriginalPlus(`${BOM}a`, "a\n\nX\n", ["X"])).toBe(false);
  });

  it("R2 R5 removing every section of Glosa gives the original; new ignores yours", () => {
    const text = `${BOM}# Mío\r\n\r\nTexto.\r\n`;
    const { session } = open(text);
    session.write("usage", "## Uso\n\nAsí.");
    expect(session.result()).not.toBe(text);
    for (const id of [...session.getState().draft.sections]) session.remove(id);
    expect(session.result()).toBe(text);
    session.setMode("new");
    expect(session.result()).toBe("");
    session.add("usage");
    expect(session.result()).toBe("## Uso\n\nAsí.\n");
  });

  it("R2 adds a section with no data once it is written by hand", () => {
    const { session } = open("# Mío\n");
    session.add("demo");
    expect(session.result()).not.toContain("Probar la demo");
    session.write("demo", "## Demo\n\nProbar la demo.");
    expect(session.result()).toContain("Probar la demo");
  });
});

const YOURS = "# Mío\n\n## Instalación\n\nA mano.\n\n### Con Docker\n\nCompose.\n";

describe("choices in the draft", () => {
  const entryOf = (session: ReturnType<typeof open>["session"], id: string) =>
    session.entries().find((entry) => entry.generated?.id === id);

  async function saved(value: "generated" | "both" = "generated") {
    vi.useFakeTimers();
    const { session, save } = open(YOURS);
    session.attach("a");
    await vi.advanceTimersByTimeAsync(0);
    session.choose(entryOf(session, "install")?.id as string, value);
    await vi.advanceTimersByTimeAsync(SETTLED_MS);
    return { draft: save.mock.calls.at(-1)?.[1], result: session.result() };
  }

  async function reopened(text: string, stored: unknown) {
    vi.useFakeTimers();
    const { session, save } = open(text, stored);
    session.attach("a");
    await vi.advanceTimersByTimeAsync(0);
    return { session, save };
  }

  it("R13 applies the saved choice to the same text", async () => {
    const { draft, result } = await saved();
    const { session } = await reopened(YOURS, draft);
    expect(session.getState().dropped).toBe(0);
    expect(session.result()).toBe(result);
    expect(result).not.toContain("A mano.");
  });

  it("R13 drops it, and says so, if your section changed", async () => {
    const { draft } = await saved();
    const changed = YOURS.replace("A mano.", "Otra cosa.");
    const { session, save } = await reopened(changed, draft);
    expect(session.getState().dropped).toBe(1);
    expect(session.result()).toContain("Otra cosa.");
    expect(save).not.toHaveBeenCalled();
  });

  it("R13 does not move it to another section when yours moves", async () => {
    const { draft } = await saved();
    const { session } = await reopened(`# Mío\n\n## Licencia\n\nMIT.\n\n${YOURS.slice(7)}`, draft);
    expect(session.getState().dropped).toBe(0);
    expect(session.result()).toContain("MIT.");
    expect(session.result()).not.toContain("A mano.");
  });

  it("R13 keeps the choice of a section that is out, and drops it if your text changed", async () => {
    const { draft, result } = await saved();
    const stored = draft as { sections: string[] };
    const out = { ...stored, sections: stored.sections.filter((id) => id !== "install") };

    const same = await reopened(YOURS, out);
    expect(same.session.getState().dropped).toBe(0);
    expect(same.session.result()).toContain("A mano.");
    same.session.setTemplate("complete");
    expect(same.session.result()).toBe(result);

    const changed = await reopened(YOURS.replace("A mano.", "Otra cosa."), out);
    expect(changed.session.getState().dropped).toBe(1);
    expect(changed.session.getState().draft.choices).toEqual([]);
  });

  it("R13 does not forget the choices of the sections a template leaves out", async () => {
    const yours = "# Mío\n\n## Tecnologías\n\nA mano.\n";
    const { session } = await reopened(yours, undefined);
    session.choose(entryOf(session, "stack")?.id as string, "both");
    session.write("stack", "## Tecnologías\n\nDe Glosa.");
    const chosen = session.result();
    session.setTemplate("essential");
    expect(session.result()).not.toContain("De Glosa.");
    // Quitar otra no se lleva la que está esperando.
    session.remove("usage");
    session.setTemplate("complete");
    expect(session.result()).toBe(chosen);
  });

  it("R13 forgets the choice of a section taken out", async () => {
    const { session } = await reopened(YOURS, undefined);
    session.choose(entryOf(session, "install")?.id as string, "generated");
    session.remove("install");
    expect(session.getState().draft.choices).toEqual([]);
    // Volver a añadirla es pedirla: entra, y la tuya se queda.
    session.add("install");
    expect(session.getState().draft.choices).toMatchObject([{ value: "both" }]);
    expect(session.result()).toContain("A mano.");
  });

  it("R13 reads a draft of the first version and converts it", () => {
    const old = { version: 1, template: "essential", sections: ["usage"], texts: { usage: "x" } };
    expect(parseDraft(old, known)).toEqual({ ...old, version: 2, mode: "merge", choices: [] });
    const good = defaultDraft(build, "essential");
    const choice = { section: "usage", own: null, value: "existing" };
    expect(parseDraft({ ...good, choices: [choice] }, known)?.choices).toEqual([choice]);
    for (const bad of [
      { ...good, mode: "other" },
      { ...good, choices: undefined },
      { ...good, choices: [{ ...choice, value: "x" }] },
      { ...good, choices: [{ ...choice, own: 1 }] },
      { ...good, choices: [{ ...choice, section: "nope" }] },
      { ...good, choices: [choice, choice] },
      { ...good, version: 3 },
    ]) {
      expect(parseDraft(bad, known)).toBeNull();
    }
  });
});

describe("compare", () => {
  const compare = (mine: string, generated: string) => compareTexts(mine, generated, diffLines);

  it("R8 says whose each line is", () => {
    expect(compare("## Uso\nmía\n", "## Uso\nsuya")).toEqual({
      kind: "lines",
      lines: [
        { side: "both", text: "## Uso" },
        { side: "mine", text: "mía" },
        { side: "generated", text: "suya" },
      ],
    });
  });

  it("R10 tells equal and spacing apart", () => {
    expect(compare("## Uso\n\ntexto\n\n", "## Uso\n\ntexto").kind).toBe("equal");
    expect(compare(`${BOM}## Uso  \r\n\r\ntexto\r\n`, "## Uso\n\ntexto").kind).toBe("spacing");
    expect(compare("## Uso\ntexto", "## Uso\nTexto").kind).toBe("lines");
  });

  it("R9 folds long equal runs and opens them", () => {
    const lines = Array.from({ length: 30 }, (_, at) => ({
      side: at === 15 ? ("mine" as const) : ("both" as const),
      text: String(at),
    }));
    const rows = foldLines(lines, new Set());
    expect(
      rows.filter((row) => row.kind === "fold").map((row) => row.kind === "fold" && row.count),
    ).toEqual([13, 12]);
    expect(foldLines(lines, new Set([0, 18]))).toHaveLength(30);
  });

  const alternating = (odd: string) =>
    Array.from({ length: 6000 }, (_, at) => (at % 2 ? `${odd} ${at}` : `igual ${at}`)).join("\n");

  const words = (lines: number, width: number, seed: string) =>
    Array.from({ length: lines }, (_, at) => `${seed}${at}`.padEnd(width, seed)).join("\n");
  const megabyte: [string, string, string][] = [
    ["nothing in common, 20.000 lines each", words(19_900, 52, "a"), words(19_900, 52, "b")],
    ["nothing in common, 2.000 lines each", words(2000, 520, "a"), words(2000, 520, "b")],
    ["nothing in common, one line each", "a".repeat(1_048_576), "b".repeat(1_048_576)],
    ["one million short lines", "a\n".repeat(524_288), "b\n".repeat(524_288)],
    [
      "repeated lines",
      "igual\n".repeat(19_000),
      `${"igual\n".repeat(17_500)}${"otra\n".repeat(900)}`,
    ],
    ["many spaces", `${" ".repeat(1_048_576)}a`, `${"\n".repeat(1_048_576)}b`],
    ["thousands of alternating changes", alternating("mía"), alternating("otra")],
  ];
  // El requisito. Las máquinas de la CI son más lentas.
  const limit = process.env.CI ? 300 : 100;

  it("R10 tells spacing apart in texts too long to compare line by line", () => {
    const lines = "igual\n".repeat(30_000);
    expect(compare(lines, lines.replaceAll("\n", "  \r\n")).kind).toBe("spacing");
    expect(compare(lines, `${lines}más`).kind).toBe("too-big");
  });

  it("R11 says how many lines of a huge pair are not shown", () => {
    const [mine, generated] = ["a\n".repeat(30_000), "b\n".repeat(25_000)];
    const found = compare(mine, generated);
    if (found.kind !== "too-big") throw new Error(found.kind);
    const shown = (side: string) => found.lines.filter((line) => line.side === side).length;
    expect(shown("mine")).toBeLessThanOrEqual(2000);
    expect(shown("generated")).toBeLessThanOrEqual(2000);
    expect(found.lines.length + found.hidden).toBe(55_000);
  });

  it("R11 gives up on a megabyte in little time", () => {
    for (const [name, mine, generated] of megabyte) {
      const times = Array.from({ length: 5 }, () => {
        const start = performance.now();
        compare(mine, generated);
        return performance.now() - start;
      }).sort((a, b) => a - b);
      console.log(
        `R11 ${name}: median ${times[2]?.toFixed(0)} ms, worst ${times[4]?.toFixed(0)} ms`,
      );
      expect(times[2], name).toBeLessThanOrEqual(limit);
    }
  });

  it("R8 R9 writes the side of each line and opens a fold with the keyboard", async () => {
    const same = Array.from({ length: 12 }, (_, at) => `línea ${at}`).join("\n");
    render(<DiffView mine={`${same}\nmía`} generated={`${same}\nsuya`} />);
    const fold = await screen.findByRole("button", { name: /Abrir 10 líneas iguales/ });
    const rows = () => screen.getAllByRole("listitem").map((row) => row.textContent);
    expect(rows()).toContain("tuya mía");
    expect(rows()).toContain("generada suya");
    expect(rows()).toContain("las dos línea 11");
    fold.focus();
    await userEvent.keyboard("{Enter}");
    expect(rows()).toHaveLength(14);
    expect(document.activeElement?.textContent).toBe("las dos línea 0");
  });
});

describe("existing README", () => {
  const project = (fact: object | null, sources: [string, string][], files: object[] = []) =>
    ({
      model: { ...model(fact ? { existingReadme: fact } : {}), files },
      sources,
    }) as unknown as StoredProject;
  const found = { status: "found", value: "README.md", sources: [] };
  const never = () => false;

  it("R1 R3 reads it, or says why not", () => {
    expect(findReadme(project(null, []), never)).toEqual({ status: "none" });
    expect(findReadme(project(found, [["README.md", "a\uFFFD"]]), () => true)).toMatchObject({
      status: "read",
      text: "a\uFFFD",
      hasSecret: true,
      hasBadBytes: true,
    });
    const skipped = (reason: string) => [
      { path: "README.md", status: { kind: "skipped", reason } },
    ];
    expect(findReadme(project(found, [], skipped("too-large")), never)).toMatchObject({
      status: "unreadable",
      reason: "too-large",
    });
    expect(findReadme(project(null, [], skipped("user-excluded")), never)).toMatchObject({
      status: "unreadable",
      reason: "user-excluded",
    });
    const two = { status: "conflict", options: [{ value: "README.md" }, { value: "readme.md" }] };
    expect(findReadme(project(two, []), never)).toMatchObject({ reason: "conflict" });
  });
});

describe("screen", () => {
  async function show(text: string) {
    const { ReadmeScreen } = await import("../src/features/readme/readme-screen");
    const project = {
      model: model({ existingReadme: { status: "found", value: "README.md", sources: [] } }),
      sources: [["README.md", text]],
    } as unknown as StoredProject;
    const session = await loadSession(project, null);
    render(<ReadmeScreen project={project} target={null} savingProject={false} />);
    return session;
  }
  const entry = (name: string) => screen.getByRole("article", { name });
  const press = (name: string, inside: HTMLElement = document.body) =>
    userEvent.click(within(inside).getByRole("button", { name }));

  const TEXT =
    "# Mío\n\n## Instalación\n\nA mano.\n\n### Con Docker\n\nCompose.\n\n## Créditos\n\nYo.\n";

  it("R1 R4 R5 R7: warns what would be lost, and going back loses nothing", async () => {
    const session = await show(TEXT);
    expect(screen.getByRole<HTMLInputElement>("radio", { name: /^Unir con el tuyo/ }).checked).toBe(
      true,
    );
    expect(within(entry("Créditos")).getByText("Solo tuya")).toBeTruthy();
    expect(within(entry("Créditos")).queryByRole("button", { name: /Añadir|La/ })).toBeNull();
    expect(within(entry("Instalación")).getByText("En los dos")).toBeTruthy();
    expect(within(entry("Licencia")).getByText("Solo de Glosa")).toBeTruthy();
    const before = session.result();

    await press("La generada", entry("Instalación"));
    expect(session.result()).toBe(before);
    await within(entry("Instalación")).findByText("Con Docker", { selector: "li" });
    expect(document.activeElement?.textContent).toBe("Seguir con la mía");
    await press("Seguir con la mía");
    expect(session.result()).toBe(before);

    await press("La generada", entry("Instalación"));
    const replace = screen.getByRole<HTMLButtonElement>("button", { name: "Sí, usar la generada" });
    await vi.waitFor(() => expect(replace.disabled).toBe(false));
    await userEvent.click(replace);
    expect(session.result()).not.toContain("A mano.");
    expect(screen.getByText(/Cambias 1 sección tuya por la generada/)).toBeTruthy();
    await press("La mía", entry("Instalación"));
    expect(session.result()).toBe(before);

    await press("Ver el texto del resultado");
    expect(document.querySelector("[data-result]")?.textContent).toBe(before);
  });

  it("R6 says where a topic is already covered and goes there", async () => {
    await show("# Mío\n\n## Instalación\n\nA mano.\n\n### Licencia\n\nMIT.\n");
    const license = entry("Licencia");
    expect(within(license).getByText("Ya se trata en «Licencia».")).toBeTruthy();
    await press("Ir a «Licencia»", license);
    expect(document.activeElement?.textContent).toBe("Instalación");
  });

  it("R5 says what «Añadir» from outside did, and keeps yours if the section was in both", async () => {
    const session = await show(TEXT);
    session.setMode("new");
    session.remove("install");
    session.setMode("merge");
    await press(
      "Añadir Instalación",
      await screen.findByRole("region", { name: "Secciones que no entran" }),
    );
    const both = within(entry("Instalación")).getByRole("button", { name: "Las dos" });
    expect(both.getAttribute("aria-pressed")).toBe("true");
    expect(session.result()).toContain("A mano.");
    expect(session.result()).toContain("## Instalación\n\n> **Pendiente:**");
    expect(screen.getByText("Instalación: entra junto a la tuya.")).toBeTruthy();
  });

  it("R6 says your section that covered a topic is gone, and adds it only if asked", async () => {
    const session = await show("# Mío\n\n## Instalación\n\nA mano.\n\n### Licencia\n\nMIT.\n");
    await press("La generada", entry("Instalación"));
    const replace = screen.getByRole<HTMLButtonElement>("button", { name: "Sí, usar la generada" });
    await vi.waitFor(() => expect(replace.disabled).toBe(false));
    await userEvent.click(replace);
    const license = entry("Licencia");
    expect(license.textContent).toContain(
      "Lo trataba «Licencia», en una sección tuya que ya no entra.",
    );
    expect(session.result()).not.toContain("## Licencia");
    await press("Añadir", license);
    expect(session.result()).toContain("## Licencia");
    await press("La mía", entry("Instalación"));
    expect(screen.queryByText(/ya no entra/)).toBeNull();
  });

  it("R5 says on the entry that your edited text of Glosa does not go in", async () => {
    const session = await show(TEXT);
    const note = /Has editado el texto de Glosa y no entra/;
    expect(screen.queryByText(note)).toBeNull();
    session.write("install", "## Instalación\n\nRetocada.");
    session.write("license", "## Licencia\n\nOtra.");
    await press("No añadir", entry("Licencia"));
    expect(session.result()).not.toContain("Retocada.");
    expect((await within(entry("Instalación")).findByText(note)).textContent).toContain("«La mía»");
    expect(within(entry("Licencia")).getByText(note).textContent).toContain("«No añadir»");
    await press("Las dos", entry("Instalación"));
    expect(within(entry("Instalación")).queryByText(note)).toBeNull();
  });

  it("R7 reads the subtitles as they are written, not what only looks like one", async () => {
    await show(
      "# Mío\n\n## Instalación\n\n```sh\n# no es un título\n```\n\n### Con `docker` y **más**\n\nA mano\n---\n",
    );
    await press("La generada", entry("Instalación"));
    const warning = entry("Instalación").querySelector("fieldset.merge-warning") as HTMLElement;
    await within(warning).findByText("Con docker y más");
    expect(
      within(warning)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual(["Con docker y más"]);
  });

  it("R7 shows every subtitle, a stretch at a time, without losing the focus", async () => {
    const titles = Array.from({ length: 45 }, (_, at) => `### Paso ${at + 1}\n\nx`).join("\n\n");
    await show(`# Mío\n\n## Instalación\n\n${titles}\n`);
    await press("La generada", entry("Instalación"));
    await userEvent.click(await screen.findByRole("button", { name: /Ver más subtítulos/ }));
    const listed = () =>
      within(entry("Instalación").querySelector("fieldset.merge-warning") as HTMLElement)
        .getAllByRole("listitem")
        .map((item) => item.textContent);
    expect(listed()).not.toContain("Paso 45");
    await userEvent.click(screen.getByRole("button", { name: /Ver más subtítulos/ }));
    expect(listed()).toContain("Paso 45");
    expect(screen.queryByRole("button", { name: /Ver más subtítulos/ })).toBeNull();
    expect(document.activeElement?.textContent).toBe("Paso 41");
  });

  it("R16 keeps the focus when «Dibujarla» and the last «Ver más del resultado» go away", async () => {
    await show(`# Mío\n\n## Créditos\n\n${"palabra ".repeat(30_000)}\n`);
    await press("Ver Créditos");
    await press("Dibujarla");
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement?.textContent).toContain("palabra");
    await press("Ver el texto del resultado");
    for (let more = screen.queryByRole("button", { name: "Ver más del resultado" }); more; ) {
      await userEvent.click(more);
      more = screen.queryByRole("button", { name: "Ver más del resultado" });
    }
    expect(document.activeElement).toBe(document.querySelector("[data-result]"));
  });

  it("R14 warns about a key in your README, and leaves it", async () => {
    const key = `ghp_${"a1B2c3D4e5F6g7H8i9J0".repeat(2).slice(0, 36)}`;
    const session = await show(`# Mío\n\nLa clave es ${key}\n`);
    expect(screen.getByText(/algo que parece una clave/)).toBeTruthy();
    expect(session.result()).toContain(key);
  });
});

describe("limit cases", () => {
  it("has nothing to add to its own untouched README, and says both are equal", () => {
    const usage = "## Uso\n\nAsí se usa.";
    const first = open("");
    first.session.setMode("new");
    first.session.write("usage", usage);
    const generated = first.session.result();

    const { session } = open(generated);
    session.write("usage", usage);
    expect(session.result()).toBe(generated);
    const paired = session.entries().find((entry) => entry.generated?.id === "usage");
    expect(
      compareTexts(paired?.existing?.markdown ?? "", paired?.generated?.markdown ?? "", diffLines)
        .kind,
    ).toBe("equal");
  });

  it("lists thousands of sections a stretch at a time", async () => {
    const { ReadmeScreen } = await import("../src/features/readme/readme-screen");
    const text = `# Mío\n\n${Array.from({ length: 2000 }, (_, at) => `## Parte ${at}\n\nx\n`).join("\n")}`;
    const project = {
      model: model({ existingReadme: { status: "found", value: "README.md", sources: [] } }),
      sources: [["README.md", text]],
    } as unknown as StoredProject;
    await loadSession(project, null);
    render(<ReadmeScreen project={project} target={null} savingProject={false} />);
    expect(screen.getAllByRole("article").length).toBeLessThanOrEqual(40);
    await userEvent.click(screen.getByRole("button", { name: /Ver más secciones/ }));
    expect(screen.getAllByRole("article").length).toBeGreaterThan(40);
    expect(document.activeElement?.tagName).toBe("H2");
  });
});
