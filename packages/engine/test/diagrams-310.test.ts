// Nombres y cajas de los diagramas, el trazo de lo que no es seguro y la función de partida.
import { describe, expect, it } from "vitest";
import {
  buildDiagram,
  type Confidence,
  type DiagramRequest,
  diagramScene,
  layoutDiagram,
  renderMermaid,
  renderSvg,
  type StoredProject,
} from "../src";
import { analyze } from "./analyze-helpers";
import { m, moduleOf, project, relation } from "./diagram-helpers";

const scope = { folder: null, tests: false, groups: new Map<string, "open" | "closed">() };
const dependencies: DiagramRequest = { kind: "dependencies", external: true, ...scope };
const classes: DiagramRequest = { kind: "classes", related: false, ...scope };

const symbolOf = ({ model }: StoredProject, name: string) => {
  const found = model.symbols.find(({ qualifiedName }) => qualifiedName === name);
  if (!found) throw new Error(`sin ${name}`);
  return found;
};

const calls = (project: StoredProject, name: string) =>
  buildDiagram(project.model, {
    kind: "calls",
    from: symbolOf(project, name).id,
    depth: 2,
    direction: "both",
    possible: true,
    tests: false,
    groups: new Map(),
  });

const labels = (project: StoredProject, request: DiagramRequest) =>
  buildDiagram(project.model, request)
    .nodes.map(({ label }) => label)
    .sort();

describe("`Result` y `Result<T>` en el diagrama de clases", () => {
  it.each([
    ["en el mismo archivo", { "a.cs": "public class Result {}\npublic class Result<T> {}\n" }],
    [
      "cada uno en el suyo",
      { "Result.cs": "public class Result {}\n", "ResultOfT.cs": "public class Result<T> {}\n" },
    ],
  ])("%s", async (_, files) => {
    expect(labels(await analyze(files), classes)).toEqual(["Result", "Result<T>"]);
  });

  it("un genérico sin otro del mismo nombre se queda como está", async () => {
    const project = await analyze({
      "a.cs": "public class Box<T> {}\npublic class Other {}\n",
      "b.ts": "export class List<T> { a: T; }\n",
    });
    expect(labels(project, classes)).toEqual(["Box", "List", "Other"]);
  });
});

describe("una caja por función `_`", () => {
  const source = [
    "from functools import singledispatch",
    "",
    "def one():",
    "    pass",
    "",
    "def two():",
    "    pass",
    "",
    "@singledispatch",
    "def show(value):",
    "    pass",
    "",
    "@show.register",
    "def _(value: int):",
    "    one()",
    "",
    "@show.register",
    "def _(value: str):",
    "    two()",
    "",
  ].join("\n");

  it("cada una con sus llamadas", async () => {
    const project = await analyze({ "a.py": source });
    const from = project.model.symbols.filter(({ name }) => name === "_");
    expect(from).toHaveLength(2);
    for (const [at, target] of ["one", "two"].entries()) {
      const graph = buildDiagram(project.model, {
        kind: "calls",
        from: from[at]?.id as string,
        depth: 1,
        direction: "callees",
        possible: true,
        tests: false,
        groups: new Map(),
      });
      expect(graph.nodes.map(({ label }) => label).sort()).toEqual(["_", target]);
      expect(graph.edges).toHaveLength(1);
    }
  });

  it("las sobrecargas de las demás siguen siendo una", async () => {
    const project = await analyze({
      "a.cs": 'class A { void F() { G(1); G(""); } void G(int a) {} void G(string a) {} }\n',
    });
    const graph = calls(project, "A.F");
    expect(graph.nodes.map(({ label }) => label).sort()).toEqual(["A.F", "A.G"]);
  });
});

const packages = async (files: Record<string, string>) =>
  buildDiagram((await analyze(files)).model, dependencies)
    .nodes.filter(({ type }) => type === "package")
    .map(({ label }) => label)
    .sort();

describe("una sola caja `System`", () => {
  it("con todo lo que cuelga de él", async () => {
    expect(
      await packages({
        "A.cs":
          "using System;\nusing System.Linq;\nusing System.Text.Json;\nusing static System.Math;\nusing Systemic.Core;\nclass A {}\n",
      }),
    ).toEqual(["System", "Systemic.Core"]);
  });

  it("un paquete de npm que se le parece no entra", async () => {
    expect(await packages({ "a.ts": 'import "system.js";\nimport "systemjs";\n' })).toEqual([
      "system.js",
      "systemjs",
    ]);
  });
});

describe("lo que declara un archivo generado no es un paquete", () => {
  const project = {
    "src/App/App.csproj": '<Project Sdk="Microsoft.NET.Sdk"></Project>\n',
    "src/App/Resources/Strings.Designer.cs": "namespace App.Resources { class Strings {} }\n",
    "src/App/A.cs":
      "using App.Resources;\nusing static App.Resources.Strings;\nusing App.Missing;\nusing Newtonsoft.Json;\nclass A {}\n",
  };

  it("ni su espacio de nombres ni su tipo dan caja", async () => {
    expect(await packages(project)).toEqual(["App.Missing", "Newtonsoft.Json"]);
  });

  it("con `RootNamespace` manda ese nombre", async () => {
    expect(
      await packages({
        "src/App/App.csproj":
          '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><RootNamespace>Acme.Web</RootNamespace></PropertyGroup></Project>\n',
        "src/App/My Files/Strings.Designer.cs": "namespace Acme.Web.My_Files {}\n",
        "src/App/A.cs": "using Acme.Web.My_Files;\nusing App.My_Files;\nclass A {}\n",
      }),
    ).toEqual(["App.My_Files"]);
  });

  it("sin archivo generado, sigue siendo externo", async () => {
    expect(
      await packages({
        "src/App/App.csproj": project["src/App/App.csproj"],
        "src/App/A.cs": "using App.Resources;\nclass A {}\n",
      }),
    ).toEqual(["App.Resources"]);
  });
});

/** Un grafo de dos cajas con una línea de la certeza pedida. */
const two = (confidence: Confidence, kind = "classes") => ({
  kind: kind as "classes",
  nodes: ["A", "B"].map((id) => ({
    id,
    label: id,
    rows: [],
    groupId: null,
    ref: null,
    weight: 1,
    type: "class" as const,
    path: null,
  })),
  groups: [],
  edges: [
    {
      id: "e0",
      from: "A",
      to: "B",
      kind: "extends",
      confidence,
      inCycle: false,
      weight: 1,
      label: null,
    },
  ],
  omitted: { nodes: 0, edges: 0 },
});

describe("la línea discontinua vale también para lo deducido", () => {
  const scene = (confidence: Confidence) => {
    const graph = two(confidence);
    return diagramScene(graph, layoutDiagram(graph));
  };

  it.each(["inferred", "ambiguous"] as const)("`%s` va discontinua y con leyenda", (confidence) => {
    const { edges, legend } = scene(confidence);
    expect(edges[0]?.possible).toBe(true);
    expect(legend.map(({ text }) => text.text)).toContain("posible");
    const graph = two(confidence);
    expect(renderSvg(graph, layoutDiagram(graph), { theme: "light", title: "t" })).toContain(
      "stroke-dasharray",
    );
  });

  it("la segura sigue entera y sin leyenda", () => {
    const { edges, legend } = scene("exact");
    expect(edges[0]?.possible).toBe(false);
    expect(legend.map(({ text }) => text.text)).not.toContain("posible");
  });

  it.each([
    ["classes", "n2 <|.. n1 : posible", "n2 <|-- n1"],
    ["calls", "n1 -.-> n2", "n1 --> n2"],
    ["entities", 'n1 }o..o{ n2 : ""', 'n1 }o--o{ n2 : ""'],
  ])("en el Mermaid de %s", (kind, dashed, solid) => {
    const written = (confidence: Confidence) => renderMermaid(two(confidence, kind));
    expect(written("inferred")).toContain(dashed);
    expect(written("exact")).toContain(solid);
    expect(written("exact")).not.toContain(dashed);
  });

  it("lo deducido dentro de un ciclo sigue siendo grueso y discontinuo", () => {
    const graph = two("inferred", "dependencies");
    const [first] = graph.edges;
    const edges = [{ ...(first as (typeof graph.edges)[number]), inCycle: true }];
    const written = renderMermaid({ ...graph, edges });
    expect(written).toContain("n1 -.-> n2");
    expect(written).toContain("linkStyle 0 stroke-width:3px");
  });
});

describe("la función de partida se distingue", () => {
  const files = {
    "a.ts": "export function f() { g(); }\nexport function g() {}\n",
  };
  const drawn = async () => {
    const project = await analyze(files);
    const graph = calls(project, "g");
    return { graph, origin: symbolOf(project, "g").id, layout: layoutDiagram(graph) };
  };
  const OPTIONS = { theme: "light" as const, title: "t" };
  const KEY = "Doble borde: la función de partida.";

  it("en el SVG, con doble borde y dicho en la leyenda, sin depender del color", async () => {
    const { graph, origin, layout } = await drawn();
    const svg = renderSvg(graph, layout, { ...OPTIONS, origin });
    const rect = layout.nodes.find(({ id }) => id === origin);
    if (!rect) throw new Error("sin caja");
    const { x, y, width, height } = rect;
    const inner = `<rect x="${x + 3}" y="${y + 3}" width="${width - 6}" height="${height - 6}"`;
    expect(svg.split(inner)).toHaveLength(2);
    expect(svg).toContain(`>${KEY}</text>`);
  });

  it("en el Mermaid, con otra forma y con palabras, solo en su caja", async () => {
    const { graph, origin } = await drawn();
    const at = graph.nodes.findIndex(({ id }) => id === origin) + 1;
    const written = renderMermaid(graph, { origin });
    expect(written).toContain(`n${at}[["g · función de partida"]]`);
    expect(written.match(/función de partida/g)).toHaveLength(1);
    expect(written.match(/\[\[/g)).toHaveLength(1);
  });

  it("sin decir cuál, o con una que no está, todo queda como antes", async () => {
    const { graph, layout } = await drawn();
    const svg = renderSvg(graph, layout, OPTIONS);
    const mermaid = renderMermaid(graph);
    expect(renderSvg(graph, layout, { ...OPTIONS, origin: "nadie" })).toBe(svg);
    expect(renderMermaid(graph, { origin: "nadie" })).toBe(mermaid);
    expect(svg).not.toContain("partida");
    expect(mermaid).not.toContain("[[");
  });

  it("lo que pinta la web no cambia", async () => {
    const { graph, layout } = await drawn();
    expect(graph.nodes.flatMap(({ rows }) => rows)).toEqual([]);
    const { legend } = diagramScene(graph, layout);
    expect(legend.map(({ text }) => text.text).join(" ")).not.toContain("partida");
  });
});

describe("la caja `System` es solo de C#", () => {
  const boxes = (language: string) => {
    const model = project({
      modules: [moduleOf("a.x", language)],
      relations: [
        {
          ...relation("imports", m("a.x"), m("a.x")),
          targets: [{ kind: "external", name: "System.Linq", packageName: null }],
        },
      ],
    });
    return buildDiagram(model, dependencies)
      .nodes.filter(({ type }) => type === "package")
      .map(({ label }) => label);
  };

  it.each(["typescript", "javascript", "python"])("en %s, el nombre se conserva", (language) => {
    expect(boxes(language)).toEqual(["System.Linq"]);
  });

  it("en C#, es `System`", () => {
    expect(boxes("csharp")).toEqual(["System"]);
  });
});
