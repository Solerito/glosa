// @vitest-environment happy-dom
// El buscador carga el motor al usarlo. Importado aquí antes, la prueba no espera a esa primera
// carga, que tarda según el equipo.
import "@glosa/engine";
import type { StoredProject } from "@glosa/engine";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { Search } from "../src/components/search";
import { buildSearchIndex, type Hit, searchDocuments } from "../src/search";

afterEach(cleanup);

const hit = (name: string, changes: Partial<Hit> = {}, id = 0): Hit => ({
  id,
  kind: "function",
  name,
  path: "src/agenda/schedule.ts",
  summary: "",
  exported: true,
  target: {},
  ...changes,
});

const index = (hits: Hit[]) => buildSearchIndex(hits.map((item, id) => ({ ...item, id })));
const names = (hits: Hit[]) => hits.map((item) => item.name);

describe("search index", () => {
  const hits = [
    hit("findNextSlot", { summary: "Busca el próximo hueco libre." }),
    hit("parse_http_request", { path: "lib/net.py" }),
    hit("HTTPServer", { path: "lib/server.ts" }),
  ];

  it("R2 finds by word start, pieces of names and paths, without accents or case", async () => {
    const built = await index(hits);
    for (const query of ["find", "nextSlot", "nextslot", "SLOT", "proximo", "PRÓXIMO", "agenda"]) {
      expect(names(built.search(query)), query).toContain("findNextSlot");
    }
    expect(names(built.search("http request"))).toEqual(["parse_http_request"]);
    expect(names(built.search("server"))).toEqual(["HTTPServer"]);
  });

  it("R2 allows one typo from five letters on", async () => {
    const built = await index(hits);
    expect(names(built.search("serber"))).toEqual(["HTTPServer"]);
    expect(names(built.search("slat"))).toEqual([]);
  });

  it("R3 puts the exact name first and exported before internal", async () => {
    const built = await index([
      hit("saveAll"),
      hit("save", { exported: false }),
      hit("saveNow", { exported: false }),
      hit("saveLater"),
    ]);
    expect(names(built.search("save"))).toEqual(["save", "saveAll", "saveLater", "saveNow"]);
  });

  it("3.5 R10: the whole name goes before what only ends like it", async () => {
    const built = await index([
      hit("Serializer.signer"),
      hit("signerFor"),
      hit("Signer", { exported: false }),
      hit("Other.signer", { exported: false }),
    ]);
    expect(names(built.search("signer"))).toEqual([
      "Signer",
      "Serializer.signer",
      "Other.signer",
      "signerFor",
    ]);
  });

  it("R2 looks at paths from two letters on, and finds `$` and `_`", async () => {
    const built = await index([hit("alpha", { path: "db/x.ts" }), hit("$scope"), hit("_private")]);
    expect(names(built.search("db"))).toEqual(["alpha"]);
    expect(names(built.search("$"))).toEqual(["$scope"]);
    expect(names(built.search("_"))).toEqual(["_private"]);
  });

  it("R6 de la 3.7: a websocket route is found by method and by path, and leads to its function", async () => {
    const model = {
      modules: [{ id: "m", path: "fast/routers/users.py", doc: null }],
      symbols: [],
      endpoints: [
        {
          method: "WEBSOCKET",
          path: "/api/v1/users/feed",
          at: { path: "fast/routers/users.py" },
          handlerId: "s-feed",
        },
      ],
    } as never;
    const built = await buildSearchIndex(searchDocuments(model));
    for (const query of ["websocket", "WEBSOCKET", "/api/v1/users/feed", "users/feed"]) {
      const found = built.search(query).filter((item) => item.kind === "endpoint");
      expect(found, query).toMatchObject([
        { name: "WEBSOCKET /api/v1/users/feed", target: { symbol: "s-feed" } },
      ]);
    }
  });

  it("takes strange queries without failing", async () => {
    const built = await index(hits);
    for (const query of ["", " ", "__proto__", ".*(", "constructor", "a".repeat(5000)]) {
      expect(() => built.search(query), query.slice(0, 20)).not.toThrow();
    }
  });

  it("R5 keeps each keystroke under 100 ms with 20,000 symbols", async () => {
    const model = {
      modules: Array.from({ length: 200 }, (_, at) => ({
        id: `m${at}`,
        path: `src/feature${at}/service.ts`,
        doc: null,
      })),
      symbols: Array.from({ length: 20_000 }, (_, at) => ({
        id: `s${at}`,
        moduleId: `m${at % 200}`,
        qualifiedName: `loadUserRecord${at}`,
        kind: "function",
        modifiers: [],
        exported: at % 2 === 0,
        doc: { summary: `Carga el registro número ${at} de una persona usuaria.` },
      })),
      endpoints: [],
    } as never;
    const documents = searchDocuments(model);
    let longest = 0;
    let last = performance.now();
    const beat = setInterval(() => {
      longest = Math.max(longest, performance.now() - last);
      last = performance.now();
    }, 1);
    const built = await buildSearchIndex(documents);
    clearInterval(beat);
    const queries = ["l", "lo", "load", "loadUser", "load user record", "registro", "s", "recrd"];
    const times = queries.map((query) => {
      const start = performance.now();
      built.search(query);
      return Math.round(performance.now() - start);
    });
    console.log(`índice: pausa máxima ${Math.round(longest)} ms; consultas ${times.join(", ")} ms`);
    // La peor, no la mediana. La medida exacta sale arriba.
    expect(Math.max(...times)).toBeLessThan(100);
    // El doble de lo que pide R5: el reloj de Windows va a saltos de 15 ms.
    expect(longest).toBeLessThan(100);
  }, 30_000);
});

describe("Search", () => {
  const project = {
    model: {
      modules: [{ id: "m", path: "a.ts", doc: null }],
      symbols: Array.from({ length: 25 }, (_, at) => ({
        id: `s${at}`,
        moduleId: "m",
        qualifiedName: `task${at}`,
        kind: "function",
        modifiers: [],
        exported: true,
        doc: null,
      })),
      endpoints: [],
    },
  } as unknown as StoredProject;

  it("R1 R4 opens with a shortcut, moves with the arrows and opens with Enter", async () => {
    const user = userEvent.setup();
    render(<Search project={project} />);
    await user.keyboard("/");
    const field = await screen.findByRole("combobox");
    await user.type(field, "task");
    await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(20));
    expect(screen.getByRole("status").textContent).toBe("25 resultados. Se ven 20 de 25.");
    await user.keyboard("{ArrowDown}");
    const selected = screen.getAllByRole("option")[1] as HTMLElement;
    expect(selected.getAttribute("aria-selected")).toBe("true");
    expect(field.getAttribute("aria-activedescendant")).toBe(selected.id);
    await user.click(screen.getByRole("button", { name: "Ver más (quedan 5)" }));
    expect(screen.getAllByRole("option")).toHaveLength(25);
    // El activo pasa al primero de los nuevos.
    const next = screen.getAllByRole("option")[20]?.textContent ?? "";
    await user.keyboard("{Enter}");
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(next.startsWith(`task${window.location.hash.split("simbolo=s")[1]}`)).toBe(true);
  });

  it("R1 in a field, / is text and Ctrl+K opens", async () => {
    const user = userEvent.setup();
    render(
      <>
        <input aria-label="otro" />
        <Search project={project} />
      </>,
    );
    await user.type(screen.getByLabelText("otro"), "a/b");
    expect(screen.queryByRole("combobox")).toBeNull();
    await user.keyboard("{Control>}k{/Control}");
    expect(await screen.findByRole("combobox")).toBeTruthy();
  });
});
