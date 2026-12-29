// `buildReadme` y `renderReadme`: R1 a R13 de la 2.2, una tabla de casos por sección.
import { describe, expect, it } from "vitest";
import {
  buildReadme,
  type FileRecord,
  type ReadmeSectionId,
  type ReadmeTemplate,
  renderReadme,
} from "../src";
import {
  at,
  conflict,
  endpoint,
  found,
  list,
  missing,
  modelOf,
  sectionOf,
  texts,
} from "./readme-helpers";

const ALL: ReadmeSectionId[] = [
  "intro",
  "demo",
  "stack",
  "decisions",
  "requirements",
  "install",
  "environment",
  "usage",
  "docker",
  "tests",
  "endpoints",
  "structure",
  "license",
];

const ORDER: Record<ReadmeTemplate, ReadmeSectionId[]> = {
  essential: ["intro", "requirements", "install", "environment", "usage", "license"],
  complete: [
    "intro",
    "stack",
    "requirements",
    "install",
    "environment",
    "usage",
    "docker",
    "tests",
    "endpoints",
    "structure",
    "license",
  ],
  portfolio: [
    "intro",
    "demo",
    "stack",
    "decisions",
    "requirements",
    "install",
    "usage",
    "tests",
    "structure",
    "license",
  ],
};

const TEMPLATES = Object.keys(ORDER) as ReadmeTemplate[];

/** Los archivos del modelo, leídos. */
const there = (...paths: string[]): FileRecord[] =>
  paths.map((path) => ({
    path,
    size: 1,
    hash: null,
    role: "manifest",
    language: null,
    isTest: false,
    status: { kind: "analyzed" },
  }));

describe("R1 a R3: secciones y plantillas", () => {
  it.each(TEMPLATES)("%s: las trece, una vez, y las que no usa al final", (template) => {
    const document = buildReadme(modelOf(), template);
    const ids = document.sections.map(({ id }) => id);
    expect(document.template).toBe(template);
    expect(ids).toEqual([...ORDER[template], ...ALL.filter((id) => !ORDER[template].includes(id))]);
  });

  it.each([
    ["essential", ["intro", "install", "usage", "license"]],
    ["complete", ["intro", "install", "usage", "license"]],
    ["portfolio", ["intro", "demo", "decisions", "install", "usage", "license"]],
  ] as const)("%s sin datos: entran solo las de siempre, pendientes", (template, expected) => {
    const sections = buildReadme(modelOf(), template).sections;
    const included = sections.filter((section) => section.included);
    expect(included.map(({ id }) => id)).toEqual(expected);
    for (const section of sections) {
      expect(section.state).toBe("empty");
      expect(section.data).toEqual([]);
      expect(section.pending.length).toBeGreaterThan(0);
      expect(section.markdown).toContain("> **Pendiente:** ");
      expect(section.markdown.endsWith("\n")).toBe(false);
      expect(section.omitted).toBe(0);
    }
  });

  it("una de la plantilla con datos entra; una que no usa, no", () => {
    const model = modelOf({
      docker: list([{ kind: "dockerfile", name: "Dockerfile" }, "Dockerfile"]),
    });
    expect(sectionOf(model, "docker", "complete").included).toBe(true);
    expect(sectionOf(model, "docker", "essential").included).toBe(false);
  });

  it("cada sección lleva su título", () => {
    const sections = buildReadme(modelOf(), "complete").sections;
    expect(Object.fromEntries(sections.map(({ id, title }) => [id, title]))).toEqual({
      intro: "carpeta",
      demo: "Demo",
      stack: "Tecnologías",
      decisions: "Decisiones técnicas",
      requirements: "Requisitos",
      install: "Instalación",
      environment: "Variables de entorno",
      usage: "Uso",
      docker: "Docker",
      tests: "Pruebas",
      endpoints: "Endpoints",
      structure: "Estructura",
      license: "Licencia",
    });
  });
});

describe("intro", () => {
  it("R2: con nombre y descripción está lista", () => {
    const section = sectionOf(
      modelOf({
        name: found("reservas", "package.json"),
        description: found("Reservas de salas", "package.json"),
      }),
      "intro",
    );
    expect(section.markdown).toBe("# reservas\n\nReservas de salas");
    expect(section.title).toBe("reservas");
    expect(section.state).toBe("ready");
    expect(section.pending).toEqual([]);
    expect(section.data).toEqual([
      { text: "reservas", sources: [at("package.json")], conflict: false },
      { text: "Reservas de salas", sources: [at("package.json")], conflict: false },
    ]);
  });

  it("R4: sin nombre, el título es el de apertura, sin origen y con un pendiente", () => {
    const facts = { description: found("Algo", "package.json") };
    const section = sectionOf(modelOf(facts, { files: there("package.json") }), "intro");
    expect(section.markdown.startsWith("# carpeta\n\nAlgo\n\n> **Pendiente:** ")).toBe(true);
    expect(texts(section)).toEqual(["Algo"]);
    expect(section.state).toBe("pending");
    expect(section.pending).toEqual([
      "No se sabe el nombre del proyecto: el título es el nombre con el que se abrió. " +
        "Se ha mirado en package.json.",
    ]);
  });

  it("R6: dos nombres salen los dos y el título es el de apertura", () => {
    const section = sectionOf(
      modelOf({
        name: conflict(["uno", "package.json"], ["dos", "pyproject.toml"]),
        description: found("Algo", "package.json"),
      }),
      "intro",
    );
    expect(section.title).toBe("carpeta");
    expect(section.markdown).toContain("- `uno` (según `package.json`)");
    expect(section.markdown).toContain("- `dos` (según `pyproject.toml`)");
    expect(section.data.slice(0, 2)).toEqual([
      { text: "uno", sources: [at("package.json")], conflict: true },
      { text: "dos", sources: [at("pyproject.toml")], conflict: true },
    ]);
    expect(section.pending).toEqual([
      "Hay nombres distintos: hay que elegir uno. Mientras tanto, el título es el nombre " +
        "con el que se abrió el proyecto. Se ha mirado en package.json y pyproject.toml.",
    ]);
  });

  it("R6: dos descripciones salen las dos, con su archivo", () => {
    const section = sectionOf(
      modelOf({
        name: found("a", "package.json"),
        description: conflict(["Una web", "package.json"], ["Una API", "pyproject.toml"]),
      }),
      "intro",
    );
    expect(section.markdown).toContain("- Una web (según `package.json`)");
    expect(section.markdown).toContain("- Una API (según `pyproject.toml`)");
    expect(section.pending).toEqual([
      "Hay descripciones distintas: hay que elegir una. Se ha mirado en package.json y pyproject.toml.",
    ]);
  });
});

describe("demo y decisiones", () => {
  it.each(["demo", "decisions"] as const)("%s: solo un pendiente", (id) => {
    const section = sectionOf(modelOf(), id, "portfolio");
    expect(section.included).toBe(true);
    expect(section.state).toBe("empty");
    expect(section.data).toEqual([]);
    expect(section.pending).toHaveLength(1);
    expect(section.markdown).toBe(`## ${section.title}\n\n> **Pendiente:** ${section.pending[0]}`);
  });
});

describe("tecnologías", () => {
  const tech = (name: string, version: string | null, kind = "framework") => ({
    name,
    version,
    kind: kind as "framework",
  });

  it("van por tipo, con su versión", () => {
    const section = sectionOf(
      modelOf({
        stack: list(
          [tech("Vite", "^7", "tool"), "package.json"],
          [tech("Python", null, "language"), "api/pyproject.toml"],
          [tech("React", "^19", "framework"), "package.json"],
        ),
      }),
      "stack",
    );
    expect(section.markdown).toBe(
      "## Tecnologías\n\n**Lenguajes**\n\n- Python\n\n**Frameworks**\n\n- React `^19`\n\n" +
        "**Herramientas**\n\n- Vite `^7`",
    );
    expect(texts(section)).toEqual(["Python", "React", "^19", "Vite", "^7"]);
    expect(section.state).toBe("ready");
  });

  it("R11: una tecnología con dos versiones sale una vez, con cada carpeta", () => {
    const section = sectionOf(
      modelOf({
        stack: list(
          [tech("React", "^19"), ["package.json", "admin/package.json"]],
          [tech("React", "^18"), "web/package.json"],
        ),
      }),
      "stack",
    );
    expect(section.markdown).toContain("- React `^19` (en la raíz y en `admin`), `^18` (en `web`)");
    expect(section.data[0]).toEqual({
      text: "React",
      sources: [at("package.json"), at("admin/package.json"), at("web/package.json")],
      conflict: false,
    });
  });

  it("R6: si chocan, cada versión con su archivo y un pendiente", () => {
    const section = sectionOf(
      modelOf({
        stack: list(
          [tech("FastAPI", ">=0.118"), "api/pyproject.toml", true],
          [tech("FastAPI", "==0.118.3"), "api/requirements.txt", true],
        ),
      }),
      "stack",
    );
    expect(section.markdown).toContain(
      "- FastAPI `>=0.118` (según `api/pyproject.toml`), `==0.118.3` (según `api/requirements.txt`)",
    );
    expect(section.data.every(({ conflict }) => conflict)).toBe(true);
    expect(section.pending).toEqual([
      "Hay versiones distintas de FastAPI en archivos de la misma carpeta: hay que elegir. " +
        "Se ha mirado en api/pyproject.toml y api/requirements.txt.",
    ]);
  });
});

describe("requisitos", () => {
  it("versiones y gestor, con la carpeta de lo que no está en la raíz", () => {
    const section = sectionOf(
      modelOf({
        requirements: list(
          [{ name: "node", range: ">=24" }, "package.json"],
          [{ name: "python", range: ">=3.12" }, "api/pyproject.toml"],
          [{ name: "dotnet", range: "net10.0" }, "bot/Bot.csproj"],
        ),
        packageManager: list(
          [{ name: "pnpm", version: "12.1.0" }, "package.json"],
          [{ name: "uv", version: null }, "api/uv.lock"],
        ),
      }),
      "requirements",
    );
    expect(section.markdown).toBe(
      "## Requisitos\n\n**Versiones**\n\n- Node.js `>=24`\n- Python `>=3.12` (en `api`)\n" +
        "- .NET `net10.0` (en `bot`)\n\n**Gestor de paquetes**\n\n- pnpm `12.1.0`\n- uv (en `api`)",
    );
    expect(texts(section)).toEqual(
      expect.arrayContaining(["node", ">=24", "dotnet", "net10.0", "pnpm", "12.1.0", "uv"]),
    );
    expect(section.state).toBe("ready");
  });

  it("R6: si chocan, las dos versiones con su archivo y un pendiente con el nombre", () => {
    const section = sectionOf(
      modelOf({
        requirements: list(
          [{ name: "node", range: ">=22" }, "package.json", true],
          [{ name: "node", range: ">=24" }, "otro.json", true],
        ),
        packageManager: list([{ name: "npm", version: null }, "package-lock.json"]),
      }),
      "requirements",
    );
    expect(section.markdown).toContain(
      "- Node.js `>=22` (según `package.json`), `>=24` (según `otro.json`)",
    );
    expect(section.pending).toEqual([
      "Hay versiones distintas de Node.js en la misma carpeta: hay que elegir. " +
        "Se ha mirado en package.json y otro.json.",
    ]);
  });

  it("que falte el gestor de paquetes solo lo dice la instalación", () => {
    const model = modelOf({
      requirements: list([{ name: "node", range: ">=24" }, "package.json"]),
    });
    const section = sectionOf(model, "requirements");
    expect(section.pending).toEqual([]);
    expect(section.state).toBe("ready");
    expect(sectionOf(model, "install").state).not.toBe("ready");
  });
});

describe("instalación", () => {
  it("R7: un comando por carpeta, en su bloque", () => {
    const section = sectionOf(
      modelOf({
        install: list(
          ["uv sync", "api/uv.lock"],
          ["pnpm install", ["package.json", "pnpm-lock.yaml"]],
        ),
      }),
      "install",
    );
    expect(section.markdown).toBe(
      "## Instalación\n\n### En la raíz\n\n```sh\npnpm install\n```\n\n" +
        "### En `api`\n\n```sh\nuv sync\n```",
    );
    expect(section.data[0]).toEqual({
      text: "pnpm install",
      sources: [at("package.json"), at("pnpm-lock.yaml")],
      conflict: false,
    });
  });

  it("solo en la raíz no lleva título de carpeta", () => {
    const model = modelOf({ install: list(["npm install", "package-lock.json"]) });
    expect(sectionOf(model, "install").markdown).toBe("## Instalación\n\n```sh\nnpm install\n```");
  });

  it("R6: dos gestores salen los dos, con su archivo y un pendiente", () => {
    const model = modelOf({
      install: list(
        ["npm install", "package-lock.json", true],
        ["pnpm install", "pnpm-lock.yaml", true],
      ),
    });
    const section = sectionOf(model, "install");
    expect(section.markdown).toContain(
      "- `npm install` (según `package-lock.json`)\n- `pnpm install` (según `pnpm-lock.yaml`)",
    );
    expect(section.markdown).not.toContain("```");
    expect(section.pending).toEqual([
      "Hay más de una forma de instalar en la misma carpeta: hay que elegir una. " +
        "Se ha mirado en package-lock.json y pnpm-lock.yaml.",
    ]);
  });

  it("dos comandos que no chocan no van seguidos, y queda decir cuáles hacen falta", () => {
    const model = modelOf({
      install: list(
        ["pip install -r requirements.txt", "requirements.txt"],
        ["uv sync", "uv.lock"],
      ),
    });
    const section = sectionOf(model, "install");
    expect(section.markdown).not.toContain("```");
    expect(section.state).toBe("pending");
    expect(section.pending).toEqual([
      "Hay varios comandos de instalación en la raíz: falta decir cuáles hacen falta. " +
        "Se ha mirado en requirements.txt y uv.lock.",
    ]);
  });
});

describe("R5 y R7: carpetas con scripts y sin gestor de Node", () => {
  const dev = { name: "dev", command: "vite" };
  const manager = (name: string) => ({ name, version: null });
  const asked = (where: string, files: string) =>
    `No se sabe con qué gestor de paquetes se instala lo de ${where}: hay scripts, pero ningún ` +
    `gestor de Node allí ni por encima. Se ha mirado en ${files}.`;

  it("quedan pendientes, todas en un aviso, aunque otra carpeta sí tenga comando", () => {
    const model = modelOf({
      install: list(["pip install -r requirements.txt", "api/requirements.txt"]),
      scripts: list([dev, ["web/package.json", "docs/site/package.json"]]),
    });
    const section = sectionOf(model, "install");
    expect(section.state).toBe("pending");
    expect(section.pending).toEqual([
      asked("web y docs/site", "web/package.json y docs/site/package.json"),
    ]);
  });

  it("la raíz se llama así", () => {
    const model = modelOf({
      install: list(["uv sync", "api/uv.lock"]),
      scripts: list([dev, "package.json"]),
    });
    expect(sectionOf(model, "install").pending).toEqual([asked("la raíz", "package.json")]);
  });

  it.each([
    [
      "`pip` en la raíz",
      ["pip install -r requirements.txt", "requirements.txt"],
      "web/package.json",
      "web",
    ],
    [
      "`pip` y los scripts en la raíz",
      ["pip install -r requirements.txt", "requirements.txt"],
      "package.json",
      "la raíz",
    ],
    ["`dotnet restore`", ["dotnet restore", "A.csproj"], "ClientApp/package.json", "ClientApp"],
  ] as const)("un comando de otro ecosistema no la cubre: %s", (_, install, file, where) => {
    const model = modelOf({ install: list([...install]), scripts: list([dev, file]) });
    expect(sectionOf(model, "install").pending).toEqual([asked(where, file)]);
  });

  it("con un gestor de Node en la carpeta o por encima, no", () => {
    const model = modelOf({
      install: list(["pnpm install", "pnpm-lock.yaml"], ["uv sync", "api/uv.lock"]),
      packageManager: list([manager("pnpm"), "pnpm-lock.yaml"], [manager("uv"), "api/uv.lock"]),
      scripts: list([dev, ["web/app/package.json", "api/package.json", "package.json"]]),
    });
    expect(sectionOf(model, "install").pending).toEqual([]);
  });

  it("con dos gestores no falta ninguno: eso ya tiene su aviso", () => {
    const model = modelOf({
      install: list(
        ["npm install", "package-lock.json", true],
        ["pnpm install", "pnpm-lock.yaml", true],
      ),
      packageManager: list(
        [manager("npm"), "package-lock.json", true],
        [manager("pnpm"), "pnpm-lock.yaml", true],
      ),
      scripts: list([dev, "web/package.json"]),
    });
    expect(sectionOf(model, "install").pending).toHaveLength(1);
  });

  it("R4: las carpetas que nombra el aviso están en los datos", () => {
    const model = modelOf({
      install: list(["uv sync", "api/uv.lock"]),
      scripts: list([dev, ["web/package.json", "package.json"]]),
    });
    expect(sectionOf(model, "install").data).toContainEqual({
      text: "web",
      sources: [at("web/package.json")],
      conflict: false,
    });
  });

  it("sin ningún comando basta con el aviso de siempre", () => {
    const model = modelOf({ scripts: list([dev, "web/package.json"]) });
    expect(sectionOf(model, "install").pending).toHaveLength(1);
  });
});

describe("uso", () => {
  const script = (name: string, command = "x") => ({ name, command });
  const node = (name: string) => ({ name, version: null });

  it("R8: con el gestor de su carpeta o de la más cercana por encima", () => {
    const section = sectionOf(
      modelOf({
        packageManager: list(
          [node("pnpm"), "pnpm-lock.yaml"],
          [node("yarn"), "web/yarn.lock"],
          [node("uv"), "web/uv.lock"],
        ),
        scripts: list(
          [script("dev", "vite"), "web/app/package.json"],
          [script("build", "tsc"), "tools/package.json"],
        ),
      }),
      "usage",
    );
    expect(section.markdown).toBe(
      "## Uso\n\n### En `web/app`\n\n| Comando | Qué ejecuta |\n| --- | --- |\n" +
        "| `yarn run dev` | `vite` |\n\n### En `tools`\n\n| Comando | Qué ejecuta |\n| --- | --- |\n" +
        "| `pnpm run build` | `tsc` |",
    );
    expect(texts(section)).toEqual(expect.arrayContaining(["dev", "vite", "build", "tsc"]));
    expect(section.state).toBe("ready");
  });

  it.each([
    ["ningún", missing("package.json"), 0],
    ["más de un", list([node("npm"), "package-lock.json"], [node("pnpm"), "pnpm-lock.yaml"]), 1],
  ])("R8: con %s gestor de Node, solo el nombre", (_, packageManager, pending) => {
    const section = sectionOf(
      modelOf({ packageManager, scripts: list([script("dev"), "package.json"]) }),
      "usage",
    );
    expect(section.markdown).toContain("| Script | Qué ejecuta |");
    expect(section.markdown).toContain("| `dev` | `x` |");
    expect(section.markdown).not.toContain("run dev");
    expect(section.pending).toHaveLength(pending);
  });

  it.each(["mi script", "a;rm -rf /", "$(x)", "-x", "a`b", "a|b", "a&b", "a\nb"])(
    "el script %s no se pone como comando",
    (name) => {
      const section = sectionOf(
        modelOf({
          packageManager: list([node("npm"), "package-lock.json"]),
          scripts: list([script(name), "package.json"]),
        }),
        "usage",
      );
      expect(section.markdown).not.toContain("npm run");
      expect(texts(section)).toContain(name);
    },
  );

  it("R5: con dos gestores, dice en qué archivos se ha mirado", () => {
    const section = sectionOf(
      modelOf({
        packageManager: list(
          [node("npm"), "web/package-lock.json", true],
          [node("pnpm"), "web/pnpm-lock.yaml", true],
        ),
        scripts: list([script("dev"), "web/package.json"]),
      }),
      "usage",
    );
    expect(section.pending).toEqual([
      "Hay más de un gestor de paquetes para los scripts de web: salen solo con su nombre " +
        "hasta que se elija uno. Se ha mirado en web/package-lock.json y web/pnpm-lock.yaml.",
    ]);
  });

  it("que falte el gestor no se dice aquí", () => {
    const section = sectionOf(
      modelOf({
        packageManager: list([node("npm"), "web/package-lock.json"]),
        scripts: list([script("dev"), "api/package.json"]),
      }),
      "usage",
    );
    expect(section.pending).toEqual([]);
  });

  it("un gestor de Python no cuenta", () => {
    const section = sectionOf(
      modelOf({
        packageManager: list([node("npm"), "package-lock.json"], [node("uv"), "uv.lock"]),
        scripts: list([script("test:e2e"), "package.json"]),
      }),
      "usage",
    );
    expect(section.markdown).toContain("| `npm run test:e2e` | `x` |");
  });
});

describe("variables de entorno", () => {
  it("nombres y dónde está su ejemplo", () => {
    const environment = list(
      [{ name: "PORT", hasExample: true }, ".env.example"],
      [{ name: "DB_PASSWORD", hasExample: false }, "compose.yaml"],
    );
    const files = there(".env.example", ".env.sample", ".env.template");
    const section = sectionOf(modelOf({ environment }, { files }), "environment");
    expect(section.markdown).toContain("| `PORT` | `.env.example` |");
    expect(section.markdown).toContain("| `DB_PASSWORD` | Sin ejemplo (la pide `compose.yaml`) |");
    expect(texts(section)).toEqual(["PORT", ".env.example", "DB_PASSWORD"]);
    expect(section.pending).toEqual([
      "Hay 1 variable que no está en ningún archivo de ejemplo. Se ha mirado en .env.example.",
    ]);
  });
});

describe("docker", () => {
  const service = (name: string) => ({ kind: "service" as const, name });

  it.each(["compose.yaml", "compose.yml", "docker-compose.yaml", "docker-compose.yml"])(
    "R9: con %s se levanta",
    (file) => {
      const model = modelOf({ docker: list([service("db"), file]) });
      const section = sectionOf(model, "docker");
      expect(section.markdown).toContain("```sh\ndocker compose up\n```");
      expect(section.markdown).toContain(`| \`db\` | \`${file}\` |`);
      expect(section.state).toBe("ready");
    },
  );

  it.each(["compose.prod.yaml", "docker-compose.override.yml", "Compose.yaml"])(
    "R9: con solo %s no se pone el comando",
    (file) => {
      const section = sectionOf(modelOf({ docker: list([service("db"), file]) }), "docker");
      expect(section.markdown).not.toContain("docker compose up\n```");
      expect(section.state).toBe("pending");
    },
  );

  it("R9: los servicios que `up` no levanta salen aparte, con su archivo", () => {
    const model = modelOf({
      docker: list(
        [service("db"), "compose.yaml"],
        [service("proxy"), "compose.prod.yaml"],
        [service("api"), ["compose.yaml", "compose.prod.yaml"]],
      ),
    });
    expect(sectionOf(model, "docker").markdown).toBe(
      "## Docker\n\n```sh\ndocker compose up\n```\n\n| Servicio | Archivo |\n| --- | --- |\n" +
        "| `db` | `compose.yaml` |\n| `api` | `compose.yaml` y `compose.prod.yaml` |\n\n" +
        "**Servicios que `docker compose up` no levanta**\n\n| Servicio | Archivo |\n" +
        "| --- | --- |\n| `proxy` | `compose.prod.yaml` |",
    );
  });

  it.each([
    ["compose.yaml", "compose.override.yaml", true],
    ["docker-compose.yml", "docker-compose.override.yml", true],
    // Con los dos, `up` lee solo `compose.yaml`.
    ["compose.yaml", "docker-compose.yaml", false],
  ])("R9: junto a %s, lo de %s se levanta: %s", (base, other, isLifted) => {
    const model = modelOf({
      docker: list([service("db"), base], [service("extra"), other]),
    });
    const { markdown } = sectionOf(model, "docker");
    expect(markdown.includes("no levanta")).toBe(!isLifted);
  });

  it.each([
    [50, 0],
    [51, 1],
  ])("R12: con %s Dockerfiles quedan fuera %s, haya los servicios que haya", (count, omitted) => {
    const files = Array.from(
      { length: count },
      (_, at): [{ kind: "dockerfile" | "service"; name: string }, string] => [
        { kind: "dockerfile", name: `d${at}/Dockerfile` },
        `d${at}/Dockerfile`,
      ],
    );
    const model = modelOf({ docker: list([service("db"), "compose.yaml"], ...files) });
    const section = sectionOf(model, "docker");
    expect(section.omitted).toBe(omitted);
    expect(section.markdown).toContain("| `db` | `compose.yaml` |");
    expect(section.markdown).toContain("- `d49/Dockerfile`");
    expect(section.markdown).not.toContain("d50/Dockerfile");
  });

  it("R7: en su carpeta, y los Dockerfiles con su ruta", () => {
    const section = sectionOf(
      modelOf({
        docker: list<{ kind: "service" | "dockerfile"; name: string }>(
          [service("db"), "infra/compose.yaml"],
          [{ kind: "dockerfile", name: "api/Dockerfile" }, "api/Dockerfile"],
        ),
      }),
      "docker",
    );
    expect(section.markdown).toContain("### En `infra`\n\n```sh\ndocker compose up\n```");
    expect(section.markdown).toContain("- `api/Dockerfile`");
    expect(section.markdown.indexOf("api/Dockerfile")).toBeLessThan(
      section.markdown.indexOf("###"),
    );
  });
});

describe("pruebas", () => {
  it("cada framework con cómo se lanza, o pendiente", () => {
    const section = sectionOf(
      modelOf({
        packageManager: list([{ name: "pnpm", version: null }, "pnpm-lock.yaml"]),
        tests: list(
          [{ framework: "Vitest", script: "test" }, "package.json"],
          [{ framework: "pytest", script: null }, "api/pyproject.toml"],
        ),
      }),
      "tests",
    );
    expect(section.markdown).toContain("| Vitest | `pnpm run test` |");
    expect(section.markdown).toContain("### En `api`");
    expect(section.markdown).toContain("| pytest | No se sabe |");
    expect(section.pending).toEqual([
      "No se sabe con qué comando se lanzan las pruebas de pytest. " +
        "Se ha mirado en api/pyproject.toml.",
    ]);
    expect(texts(section)).toEqual(["Vitest", "test", "pnpm", "pytest", "api"]);
  });

  it("sin gestor, el nombre del script", () => {
    const model = modelOf({
      tests: list([{ framework: "Jest", script: "unit" }, "package.json"]),
    });
    expect(sectionOf(model, "tests").markdown).toContain("| Jest | script `unit` |");
  });
});

describe("endpoints y estructura", () => {
  it("R10: un endpoint que no es seguro lo dice", () => {
    const model = modelOf(
      {},
      {
        endpoints: [
          endpoint("GET", "/a", "src/a.ts"),
          endpoint("POST", "/b", "src/a.ts", "inferred"),
          endpoint("ANY", "/c", "src/c.ts", "ambiguous"),
        ],
      },
    );
    const section = sectionOf(model, "endpoints");
    expect(section.markdown).toContain("| GET | `/a` | `src/a.ts` |");
    expect(section.markdown).toContain("| POST | `/b` (probable) | `src/a.ts` |");
    expect(section.markdown).toContain("| ANY | `/c` (dudosa) | `src/c.ts` |");
    expect(texts(section)).toEqual([
      "GET",
      "/a",
      "src/a.ts",
      "POST",
      "/b",
      "ANY",
      "/c",
      "src/c.ts",
    ]);
    expect(section.state).toBe("ready");
  });

  const hidden = (...files: string[]) =>
    files.map((file, at) => endpoint("GET", `/fuera${at}`, file));

  it.each([
    "fixtures/projects/app.ts",
    "a/b/testdata/app.ts",
    "src/__fixtures__/app.ts",
    "Examples/app.ts",
    "example/app.ts",
    "samples/app.ts",
    "sample/app.ts",
    "templates/app.ts",
    "template/app.ts",
    ".claude/skills/app.ts",
  ])("R10: el de %s no sale", (file) => {
    const model = modelOf({}, { endpoints: [...hidden(file), endpoint("GET", "/a", "src/a.ts")] });
    const section = sectionOf(model, "endpoints");
    expect(section.markdown).toContain("| GET | `/a` | `src/a.ts` |");
    expect(section.markdown).not.toContain("fuera");
  });

  it.each([
    "app/api/templates/route.ts",
    "app/api/samples/route.ts",
    "app/api/examples/route.ts",
    "src/templates/x.controller.ts",
    "src/.well-known/route.ts",
    "src/examples.ts",
    "fixtures.ts",
  ])("R10: el de %s es de verdad y sale", (file) => {
    const section = sectionOf(
      modelOf({}, { endpoints: [endpoint("GET", "/a", file)] }),
      "endpoints",
    );
    expect(section.markdown).toContain(`| GET | \`/a\` | \`${file}\` |`);
    expect(section.markdown).not.toContain("No sale");
  });

  it.each([
    [
      1,
      "No sale 1 endpoint de una carpeta de ejemplos, de plantillas, oculta o de datos de prueba.",
    ],
    [
      3,
      "No salen 3 endpoints de carpetas de ejemplos, de plantillas, ocultas o de datos de prueba.",
    ],
  ])("R10: dice cuántos se descartan (%s)", (count, note) => {
    const outside = hidden(...Array.from({ length: count }, (_, at) => `examples/${at}.ts`));
    const some = sectionOf(
      modelOf({}, { endpoints: [...outside, endpoint("GET", "/a", "src/a.ts")] }),
      "endpoints",
    );
    expect(some.markdown.endsWith(`| \`src/a.ts\` |\n\n${note}`)).toBe(true);
    expect(some.state).toBe("ready");

    const none = sectionOf(modelOf({}, { endpoints: outside }), "endpoints");
    expect(none.state).toBe("empty");
    expect(none.markdown).toContain(note);
    expect(none.pending).toEqual(["No queda ningún endpoint que enseñar."]);
  });

  it("R10: no cuenta como descartado el que sale por otro archivo, ni dos veces el mismo", () => {
    const model = modelOf(
      {},
      {
        endpoints: [
          endpoint("GET", "/a", "src/a.ts"),
          endpoint("GET", "/a", "examples/a.ts"),
          endpoint("GET", "/b", "examples/b.ts"),
          endpoint("GET", "/b", "fixtures/b.ts"),
        ],
      },
    );
    expect(sectionOf(model, "endpoints").markdown).toContain("No sale 1 endpoint");
  });

  it("R11: el mismo endpoint en dos archivos sale una vez", () => {
    const model = modelOf(
      {},
      { endpoints: [endpoint("GET", "/a", "src/a.ts"), endpoint("GET", "/a", "src/b.ts")] },
    );
    expect(sectionOf(model, "endpoints").markdown).toContain(
      "| GET | `/a` | `src/a.ts` y `src/b.ts` |",
    );
  });

  it("estructura: carpetas y cuántos archivos tienen, en singular y en plural", () => {
    const model = modelOf({
      structure: list(
        [{ path: "api", fileCount: 4 }, "api/pyproject.toml"],
        [{ path: "src", fileCount: 1 }, "src/app.ts"],
      ),
    });
    const section = sectionOf(model, "structure");
    expect(section.markdown).toBe("## Estructura\n\n- `api`: 4 archivos\n- `src`: 1 archivo");
    expect(texts(section)).toEqual(["api", "4", "src", "1"]);
  });
});

describe("licencia", () => {
  it("con su archivo, lo enlaza", () => {
    const section = sectionOf(
      modelOf({ license: found("MIT", "package.json", "LICENSE") }),
      "license",
    );
    expect(section.markdown).toBe(
      "## Licencia\n\nLicencia `MIT`. El texto completo está en [`LICENSE`](LICENSE).",
    );
    expect(texts(section)).toEqual(["MIT", "LICENSE"]);
  });

  it("sin archivo, solo el identificador", () => {
    const model = modelOf({ license: found("MIT", "package.json") });
    expect(sectionOf(model, "license").markdown).toBe("## Licencia\n\nLicencia `MIT`.");
  });

  it("R6: dos licencias, con su archivo", () => {
    const section = sectionOf(
      modelOf({ license: conflict(["MIT", "package.json"], ["Apache-2.0", "LICENSE"]) }),
      "license",
    );
    expect(section.markdown).toContain("- `MIT` (según `package.json`)");
    expect(section.markdown).toContain("- `Apache-2.0` (según [`LICENSE`](LICENSE))");
    expect(section.state).toBe("pending");
  });

  it("R5: sin licencia, dice dónde ha mirado", () => {
    const files = there("package.json", "LICENSE");
    const license = missing("package.json", "LICENSE");
    expect(sectionOf(modelOf({ license }, { files }), "license").pending).toEqual([
      "No se sabe la licencia. Se ha mirado en package.json y LICENSE.",
    ]);
  });
});

describe("R12: cada lista enseña 50 como mucho", () => {
  const many = Array.from({ length: 53 }, (_, at) => at);

  it.each([
    [
      "stack",
      modelOf({
        stack: list(
          ...many.map((at): [{ name: string; version: null; kind: "tool" }, string] => [
            { name: `t${at}`, version: null, kind: "tool" },
            "package.json",
          ]),
        ),
      }),
    ],
    [
      "usage",
      modelOf({
        scripts: list(
          ...many.map((at): [{ name: string; command: string }, string] => [
            { name: `s${at}`, command: "x" },
            `p${at}/package.json`,
          ]),
        ),
      }),
    ],
    [
      "environment",
      modelOf({
        environment: list(
          ...many.map((at): [{ name: string; hasExample: boolean }, string] => [
            { name: `V${at}`, hasExample: true },
            ".env.example",
          ]),
        ),
      }),
    ],
    ["endpoints", modelOf({}, { endpoints: many.map((at) => endpoint("GET", `/${at}`, "a.ts")) })],
  ] as const)("%s", (id, model) => {
    const section = sectionOf(model, id);
    expect(section.omitted).toBe(3);
    expect(section.markdown).toContain("Y 3 elementos más que no caben aquí.");
    expect(section.markdown).not.toMatch(/`(t|s|V|\/)52`|- t52/);
    expect(texts(section)).not.toEqual(expect.arrayContaining(["t52"]));
  });

  it("uno solo, en singular", () => {
    const model = modelOf({
      structure: list(
        ...many
          .slice(0, 51)
          .map((at): [{ path: string; fileCount: number }, string] => [
            { path: `d${at}`, fileCount: 1 },
            `d${at}/a.ts`,
          ]),
      ),
    });
    expect(sectionOf(model, "structure").markdown).toContain("Y 1 elemento más que no cabe aquí.");
  });
});

describe("frases", () => {
  it("un archivo repetido se nombra una vez en «Se ha mirado en»", () => {
    const model = modelOf({
      name: conflict(["uno", "package.json"], ["dos", "package.json"]),
      description: conflict(["x", "package.json"], ["y", "package.json"]),
      license: conflict(["MIT", "LICENSE"], ["ISC", "LICENSE"]),
    });
    for (const id of ["intro", "license"] as const) {
      for (const pending of sectionOf(model, id).pending) {
        expect(pending.match(/Se ha mirado en (package\.json|LICENSE)\.$/)).not.toBeNull();
      }
    }
  });

  it.each([
    ["infra", "e `infra`"],
    ["hilos", "e `hilos`"],
    ["ía", "e `ía`"],
    ["hierro", "y `hierro`"],
    ["iones", "y `iones`"],
    ["web", "y `web`"],
  ])("«y» delante de %s: %s", (folder, expected) => {
    const model = modelOf({
      install: list(["uv sync", "otra/uv.lock"]),
      scripts: list([{ name: "dev", command: "x" }, ["api/a.json", `${folder}/a.json`]]),
    });
    expect(sectionOf(model, "install").markdown).toContain(`lo de \`api\` ${expected}:`);
  });

  it("delante de «en», sigue siendo «y»", () => {
    const model = modelOf({
      requirements: list([{ name: "node", range: ">=24" }, ["api/a.json", "infra/a.json"]]),
    });
    expect(sectionOf(model, "requirements").markdown).toContain("(en `api` y en `infra`)");
  });

  it("una carpeta que no se puede escribir no deja un título vacío", () => {
    const model = modelOf({
      scripts: list([{ name: "dev", command: "x" }, ["\u0001/package.json", "a/package.json"]]),
      install: list(["npm install", "a/package-lock.json"]),
      packageManager: list([{ name: "npm", version: null }, "a/package-lock.json"]),
    });
    expect(sectionOf(model, "usage").markdown).toContain("### En una carpeta sin nombre legible\n");
    expect(sectionOf(model, "usage").markdown).not.toMatch(/### En *\n/);
    expect(sectionOf(model, "install").pending[0]).toContain(
      "lo de una carpeta sin nombre legible:",
    );
  });
});

describe("R13: renderReadme", () => {
  it("une con una línea en blanco y un salto al final", () => {
    expect(renderReadme([{ markdown: "# a" }, { markdown: "## B\n\nx" }])).toBe(
      "# a\n\n## B\n\nx\n",
    );
  });

  it("vale para un texto editado, con sus saltos de más y CRLF", () => {
    const edited = [{ markdown: "\n\n# a\r\n\r\n" }, { markdown: "" }, { markdown: "    c\n\n" }];
    expect(renderReadme(edited)).toBe("# a\n\n    c\n");
  });

  it("sin secciones, texto vacío", () => {
    expect(renderReadme([])).toBe("");
    expect(renderReadme([{ markdown: " \n" }])).toBe("");
  });
});

describe("R16: determinista y sin tocar el modelo", () => {
  it("el modelo congelado da dos veces lo mismo", () => {
    const freeze = <T>(value: T): T => {
      if (typeof value === "object" && value !== null) {
        for (const inside of Object.values(value)) freeze(inside);
        Object.freeze(value);
      }
      return value;
    };
    const model = freeze(
      modelOf(
        {
          name: found("a", "package.json"),
          install: list(["uv sync", "b/uv.lock"], ["npm install", "package-lock.json"]),
          scripts: list([{ name: "dev", command: "x" }, "b/package.json"]),
        },
        { endpoints: [endpoint("GET", "/a", "a.ts")] },
      ),
    );
    for (const template of TEMPLATES) {
      expect(buildReadme(model, template)).toEqual(buildReadme(model, template));
    }
  });
});
