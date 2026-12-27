// Dónde se ven las rutas `WEBSOCKET` (R6 de la 3.7).
import { describe, expect, it } from "vitest";
import { buildReadme, buildReference, readStoredProject } from "../src";
import { analyze } from "./analyze-helpers";
import { pages } from "./export-helpers";

const FILES = {
  "main.py": `from fastapi import FastAPI

app = FastAPI()


@app.websocket("/feed")
async def feed(socket):
    """Envía las novedades."""
    await socket.accept()
`,
};

describe("R6: las rutas `WEBSOCKET` salen donde las demás", () => {
  it("el proyecto analizado se puede guardar y abrir", async () => {
    const project = await analyze(FILES);
    expect(project.model.endpoints.map(({ method, path }) => `${method} ${path}`)).toEqual([
      "WEBSOCKET /feed",
    ]);
    expect(readStoredProject(JSON.parse(JSON.stringify(project))).ok).toBe(true);
  });

  it("en la referencia, en su módulo y con quien la atiende", async () => {
    const { model } = await analyze(FILES);
    const [module] = buildReference(model).modules;
    expect(module?.endpoints.map(({ endpoint, handler }) => [endpoint.method, handler])).toEqual([
      ["WEBSOCKET", expect.objectContaining({ name: "feed" })],
    ]);
  });

  it("en la exportación: la lista de endpoints y la página del módulo", async () => {
    const found = pages(await analyze(FILES));
    expect(found.get("endpoints.md")).toContain("| WEBSOCKET | `/feed` |");
    expect(found.get("modulos/main.py.md")).toContain("| WEBSOCKET | `/feed` |");
  });

  it("en el README", async () => {
    const { model } = await analyze(FILES);
    const section = buildReadme(model, "complete").sections.find(({ id }) => id === "endpoints");
    expect(section?.markdown).toContain("| WEBSOCKET | `/feed` | `main.py` |");
  });
});
