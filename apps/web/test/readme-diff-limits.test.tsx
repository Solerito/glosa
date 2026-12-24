// @vitest-environment happy-dom
/** Límites de las diferencias con el README existente (2.4). */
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
import { compareTexts, type DiffLine, foldLines } from "../src/features/readme/diff/compare";
import { type Build, parseDraft } from "../src/features/readme/draft";
import { createReadmeSession, loadSession, SETTLED_MS } from "../src/features/readme/session";
import { readmeTexts } from "../src/texts/es-readme";

const es = { readme: readmeTexts };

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

/** Lo que el aviso de «La generada» enseña como perdido, cuando ya deja aplicarla. */
async function losing(name: string) {
  await press("La generada", entry(name));
  const replace = screen.getByRole<HTMLButtonElement>("button", { name: "Sí, usar la generada" });
  await vi.waitFor(() => expect(replace.disabled).toBe(false));
  return replace.closest("fieldset") as HTMLFieldSetElement;
}

const BOM = "\uFEFF";

describe("R7: what would be lost", () => {
  it("R7 lists the first subtitle of a chunk that carries the byte order mark", async () => {
    // Sin título de documento, el primer trozo empieza por la marca de orden.
    const text = "### Con Docker\n\nx\n\n### Sin Docker\n\ny\n";
    const listed = async (readme: string) => {
      await show(readme);
      const warning = await losing(es.readme.intro);
      const items = within(warning).queryAllByRole("listitem");
      const found = items.map((item) => item.textContent);
      cleanup();
      return found;
    };
    expect(await listed(text)).toEqual(["Con Docker", "Sin Docker"]);
    expect(await listed(`${BOM}${text}`)).toEqual(["Con Docker", "Sin Docker"]);
  });

  it("R7 says every subtitle, or how many are not listed", async () => {
    const titles = Array.from({ length: 27 }, (_, at) => `### Paso ${at + 1}\n\nx`).join("\n\n");
    await show(`# Mío\n\n## Instalación\n\n${titles}\n`);
    const warning = await losing("Instalación");
    const text = warning.textContent ?? "";
    const all = text.includes("Paso 27");
    // Con 20 a la vista faltan 7.
    expect(all || /\b7\b.{0,20}más|más.{0,20}\b7\b/.test(text), text.slice(-80)).toBe(true);
  });

  it("R6 stops saying a topic is covered once your text that covered it is replaced", async () => {
    const session = await show("# Mío\n\n## Instalación\n\nA mano.\n\n### Licencia\n\nMIT.\n");
    await losing("Instalación");
    await press("Sí, usar la generada");
    expect(session.result()).not.toContain("### Licencia");
    expect(within(entry("Licencia")).queryByText("Ya se trata en «Licencia».")).toBeNull();
  });
});

describe("adding from outside while merging", () => {
  it("R5 «Añadir» on a section that was out really adds it", async () => {
    const session = await show("# Mío\n");
    const out = screen.getByRole("region", { name: es.readme.outside });
    const button = within(out).getAllByRole("button")[0] as HTMLButtonElement;
    const name = (button.getAttribute("aria-label") ?? "").replace(/^Añadir:? /, "");
    await userEvent.click(button);
    const added = session
      .entries()
      .find((found) => found.generated?.id === button.dataset.focus?.slice(4));
    expect(added, name).toBeDefined();
    const title = added?.generated?.title ?? "";
    const card = entry(title);
    expect(
      within(card).getByRole("button", { name: "Añadir" }).getAttribute("aria-pressed"),
      title,
    ).toBe("true");
  });
});

describe("what the screen shows against what goes out", () => {
  it("R5 does not hide your section while the result still carries it", async () => {
    const session = await show("# Mío\n\n## Instalación\n\nPalabrasmías.\n");
    await losing("Instalación");
    await press("Sí, usar la generada");
    await press("Editar Instalación", entry("Instalación"));
    await userEvent.clear(within(entry("Instalación")).getByRole("textbox"));
    expect(session.result()).toContain("Palabrasmías.");
    expect(within(entry("Instalación")).queryByText("Palabrasmías.")).not.toBeNull();
  });
});

describe("R12: copy", () => {
  it("R12 copies exactly the result, with mixed line breaks, tabs and emoji", async () => {
    const text = `${BOM}# Mío\r\n\ta\tb  \r## Uso\nfin 👩‍💻\u2028x   `;
    const user = userEvent.setup();
    const session = await show(text);
    // `readText` de la prueba quita la marca de orden: se mira lo que se entrega.
    const write = vi.spyOn(navigator.clipboard, "writeText");
    await user.click(screen.getByRole("button", { name: es.readme.copy }));
    expect(write).toHaveBeenCalledWith(session.result());
    expect(session.result().startsWith(BOM)).toBe(true);
  });
});

const EOLS = ["\n", "\r\n", "\r"];
const PIECES = [
  "# Mi proyecto",
  "## Instalación",
  "## Uso",
  "## Uso",
  "### Licencia",
  "Texto  ",
  "\ttabulado\t",
  "- lista",
  "1. uno",
  "    código",
  "```",
  "~~~~",
  "<!--",
  "-->",
  "<div>",
  "===",
  "---",
  "> cita",
  "nulo\u0000aquí",
  "emoji 👩‍💻 partido \ud83d",
  "separador\u2028de línea\u2029",
  "[ref]: https://example.test",
  BOM,
  " ",
  "",
];
const hostile = fc
  .record({
    bom: fc.boolean(),
    lines: fc.array(fc.tuple(fc.constantFrom(...PIECES), fc.constantFrom(...EOLS)), {
      maxLength: 18,
    }),
    last: fc.constantFrom("", ...PIECES),
  })
  .map(
    ({ bom, lines, last }) =>
      `${bom ? BOM : ""}${lines.map((pair) => pair.join("")).join("")}${last}`,
  );

/** Quitando lo añadido y algunos saltos a sus lados queda el original entero. Sin el motor. */
function onlyAdds(original: string, result: string, added: string[]): boolean {
  const glue = /^(?:\r\n|\r|\n|<!-- -->)*$/;
  if (added.length === 0) return result === original;
  const segments: string[] = [];
  let from = 0;
  for (const text of added) {
    const at = result.indexOf(text, from);
    if (at < 0) return false;
    segments.push(result.slice(from, at));
    from = at + text.length;
  }
  segments.push(result.slice(from));
  let positions = new Set([0]);
  for (const [index, segment] of segments.entries()) {
    const next = new Set<number>();
    for (let start = 0; start <= (index === 0 ? 0 : segment.length); start += 1) {
      if (!glue.test(segment.slice(0, start))) continue;
      for (let end = start; end <= segment.length; end += 1) {
        if (!glue.test(segment.slice(end))) continue;
        for (const position of positions) {
          if (original.startsWith(segment.slice(start, end), position)) {
            next.add(position + end - start);
          }
        }
      }
    }
    positions = next;
  }
  return positions.has(original.length);
}

describe("R12: hostile files", () => {
  it("R12 keeps yours with lone CR, mixed breaks, NUL, broken emoji and U+2028", async () => {
    let additions = 0;
    await fc.assert(
      fc.asyncProperty(
        hostile,
        fc.subarray(["intro", "install", "usage", "license"] as const),
        async (text, ids) => {
          const { session } = open(text);
          for (const id of ids) session.write(id, `## Glosa ${id}\n\nAñadido ${id}.`);
          const eol = /\r\n|\r|\n/.exec(text)?.[0] ?? "\n";
          const added = session
            .entries()
            .filter((found) => found.generated && found.choice !== "existing")
            .map((found) => found.generated?.markdown.replaceAll("\n", eol) ?? "");
          additions += added.length;
          expect(onlyAdds(text, session.result(), added)).toBe(true);
        },
      ),
      { numRuns: 600 },
    );
    expect(additions).toBeGreaterThan(200);
  });
});

describe("R13: the README is another when reopened", () => {
  const body = fc.constantFrom("uno", "dos", "tres  ", "### Sub\n\nx");
  const part = fc.tuple(fc.constantFrom("Instalación", "Uso", "Licencia", "Mía"), body);
  const document = fc
    .array(part, { minLength: 1, maxLength: 5 })
    .map(
      (parts) => `# T\n\n${parts.map(([title, text]) => `## ${title}\n\n${text}\n\n`).join("")}`,
    );

  it("R13 only applies a choice to the very text it was chosen on", async () => {
    let kept = 0;
    let dropped = 0;
    await fc.assert(
      fc.asyncProperty(document, document, fc.nat(), async (before, after, pick) => {
        vi.useFakeTimers();
        const first = open(before);
        first.session.attach("a");
        await vi.advanceTimersByTimeAsync(0);
        const both = first.session.entries().filter((found) => found.generated && found.existing);
        fc.pre(both.length > 0);
        const target = both[pick % both.length];
        first.session.choose(target?.id as string, "generated");
        await vi.advanceTimersByTimeAsync(SETTLED_MS);
        const draft = first.save.mock.calls.at(-1)?.[1];

        const second = open(after, draft);
        second.session.attach("a");
        await vi.advanceTimersByTimeAsync(0);
        const choices = second.session.getState().draft.choices;
        if (choices.length === 0) {
          dropped += 1;
          expect(second.session.getState().dropped).toBe(1);
        } else {
          kept += 1;
          const now = second.session
            .entries()
            .find((found) => found.generated?.id === choices[0]?.section);
          expect(now?.existing?.markdown).toBe(target?.existing?.markdown);
        }
        vi.useRealTimers();
      }),
      { numRuns: 300 },
    );
    expect(kept).toBeGreaterThan(10);
    expect(dropped).toBeGreaterThan(10);
  });

  it("R13 never throws on a damaged draft, and what it accepts is well formed", async () => {
    const known = build("complete").map(({ id }) => id);
    const section = fc.constantFrom<unknown>("usage", "install", "nope", "__proto__", 1, null);
    const choice = fc.oneof(
      fc.anything(),
      fc.record({
        section,
        own: fc.constantFrom<unknown>(null, "1:a", 2, undefined),
        value: fc.constantFrom<unknown>("existing", "generated", "both", "x", null),
      }),
    );
    let accepted = 0;
    await fc.assert(
      fc.asyncProperty(
        fc.record(
          {
            version: fc.constantFrom<unknown>(1, 2, 3, "2"),
            template: fc.constantFrom<unknown>("essential", "complete", "x"),
            sections: fc.oneof(fc.array(section, { maxLength: 3 }), fc.anything()),
            texts: fc.oneof(fc.constant({}), fc.anything()),
            mode: fc.constantFrom<unknown>("merge", "new", "", 0),
            choices: fc.oneof(fc.array(choice, { maxLength: 3 }), fc.anything()),
          },
          { requiredKeys: [] },
        ),
        async (value) => {
          const draft = parseDraft(value, known);
          if (!draft) return;
          accepted += 1;
          expect(draft.version).toBe(2);
          expect(["merge", "new"]).toContain(draft.mode);
          const chosen = draft.choices.map((found) => found.section);
          expect(new Set(chosen).size).toBe(chosen.length);
          expect([...chosen, ...draft.sections].every((id) => known.includes(id))).toBe(true);
        },
      ),
      { numRuns: 1000 },
    );
    expect(accepted).toBeGreaterThan(0);
  });
});

/** Lo que cuenta de un texto al comparar, escrito aparte del código. */
function visible(text: string): string[] {
  const lines = text
    .replace(/^\uFEFF/, "")
    .split(/\r\n|\r|\n/)
    .map((line) => line.replace(/[ \t]+$/, ""));
  while (lines[0] === "") lines.shift();
  while (lines.at(-1) === "") lines.pop();
  return lines;
}

describe("R8 to R10: the comparison", () => {
  const side = fc
    .array(fc.tuple(fc.constantFrom("a", "b", "c ", "d\t", "", "👩‍💻"), fc.constantFrom(...EOLS)), {
      maxLength: 30,
    })
    .map((pairs) => pairs.map((pair) => pair.join("")).join(""));

  it("R8 R10 loses no line of either side, and says equal only when nothing visible differs", async () => {
    await fc.assert(
      fc.asyncProperty(side, side, async (mine, generated) => {
        const found = compareTexts(mine, generated, diffLines);
        if (found.kind === "equal" || found.kind === "spacing") {
          expect(visible(mine)).toEqual(visible(generated));
          return;
        }
        expect(visible(mine)).not.toEqual(visible(generated));
        const of = (other: string) =>
          found.lines.filter((line) => line.side !== other).map((line) => line.text);
        expect(of("generated")).toEqual(visible(mine));
        expect(of("mine")).toEqual(visible(generated));
      }),
      { numRuns: 1000 },
    );
  });

  it("R9 folding hides only equal lines and counts every one", async () => {
    const lines = fc.array(
      fc.constantFrom<DiffLine["side"]>(
        "both",
        "both",
        "both",
        "both",
        "both",
        "mine",
        "generated",
      ),
      { maxLength: 120 },
    );
    await fc.assert(
      fc.asyncProperty(lines, async (sides) => {
        const input = sides.map((found, at) => ({ side: found, text: `${at}` }));
        const shown = new Set<number>();
        let total = 0;
        for (const row of foldLines(input, new Set())) {
          if (row.kind === "line") {
            shown.add(row.at);
            total += 1;
          } else {
            total += row.count;
            for (let at = row.at; at < row.at + row.count; at += 1) {
              expect(input[at]?.side).toBe("both");
            }
          }
        }
        expect(total).toBe(input.length);
        expect(input.every((line, at) => line.side === "both" || shown.has(at))).toBe(true);
      }),
      { numRuns: 1000 },
    );
  });
});

describe("R5 R13: editing Glosa while both stay", () => {
  it("R5 «Las dos» carries the new text once and keeps yours as it was", () => {
    const yours = "# Mío\n\n## Uso\n\nA mano.\n";
    const { session } = open(yours);
    session.write("usage", "## Uso\n\nPrimera.");
    const paired = session.entries().find((found) => found.generated?.id === "usage");
    session.choose(paired?.id as string, "both");
    session.write("usage", "## Uso\n\nSegunda.");
    expect(session.result()).toContain("## Uso\n\nA mano.\n\n## Uso\n\nSegunda.");
    expect(session.result()).not.toContain("Primera.");
  });
});
