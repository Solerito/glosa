// El proyecto de ejemplo de la portada (R4 de la 1.8), tal como lo sirve la web: empaquetado.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  analyzeProject,
  languageAdapters,
  type OpenedInput,
  openInput,
  type StoredProject,
} from "../src";
import { projectOf, request } from "./analyze-helpers";
import { endpointLine } from "./endpoints-format";
import { relationLine } from "./linking-helpers";

const SCRIPT = fileURLToPath(new URL("../../../scripts/pack-sample.mjs", import.meta.url));
const temp = mkdtempSync(path.join(tmpdir(), "glosa-sample-"));

/** Cada vez en una carpeta y, si se pide, con otra zona horaria. */
function pack(folder: string, TZ = "UTC"): Buffer {
  const target = path.join(temp, folder);
  // Vitest hereda el `NODE_PATH` que pone pnpm; sin él, el script resuelve como en una terminal.
  const env = { ...process.env, NODE_PATH: "", TZ };
  execFileSync(process.execPath, [SCRIPT, target], { cwd: temp, env });
  return readFileSync(path.join(target, "taller.zip"));
}

let zip: Buffer;
let opened: OpenedInput;
let project: StoredProject;
/** Lo que tarda la primera vez, con las gramáticas sin cargar (R2 de la 3.5). */
let firstTime: number;

beforeAll(async () => {
  zip = pack("uno");
  const started = performance.now();
  const result = await openInput(
    {
      kind: "zip",
      origin: { kind: "sample" },
      data: new Blob([new Uint8Array(zip)]),
    },
    languageAdapters,
  );
  if (!result.ok) throw new Error(result.code);
  opened = result.project;
  project = projectOf(await analyzeProject(request(opened)));
  firstTime = performance.now() - started;
});

afterAll(() => {
  rmSync(temp, { recursive: true, force: true });
});

describe("el proyecto de ejemplo", () => {
  it("empaquetar dos veces da los mismos bytes, también en otra zona horaria", () => {
    expect(pack("dos", "Pacific/Auckland").equals(zip)).toBe(true);
  });

  it("R2: pesa 30 kB como mucho y la primera vez tarda menos de 3 s", () => {
    expect(zip.length).toBeLessThanOrEqual(30_000);
    expect(firstTime).toBeLessThan(process.env.CI ? 9000 : 3000);
  });

  it("lee todo menos lo que ignora su .gitignore", () => {
    const { inventory } = opened;
    expect(inventory.name).toBe("taller");
    expect(inventory.omittedFolders).toEqual([]);
    expect(
      inventory.files.map(({ path, decision }) =>
        decision.kind === "include" ? path : `${path} (${decision.reason}, ${decision.locked})`,
      ),
    ).toEqual([
      ".env.example",
      ".gitignore",
      "LICENSE",
      "README.md",
      "docker-compose.yml",
      "package.json",
      "prisma/schema.prisma",
      // Se puede incluir a mano.
      "scratch/probar-factura.ts (gitignore, false)",
      "services/estimates/app/__init__.py",
      "services/estimates/app/catalog.py",
      "services/estimates/app/main.py",
      "services/estimates/app/pricing.py",
      "services/estimates/pyproject.toml",
      "services/notices/NoticeBoard.cs",
      "services/notices/NoticeEndpoints.cs",
      "services/notices/NoticeText.cs",
      "services/notices/Notices.csproj",
      "services/notices/Program.cs",
      "src/app.ts",
      "src/data/repository.ts",
      "src/data/store.ts",
      "src/domain/errors.ts",
      "src/domain/invoice-line.ts",
      "src/domain/schedule.test.ts",
      "src/domain/schedule.ts",
      "src/domain/types.ts",
      "src/routes/appointments.ts",
      "src/routes/bikes.ts",
      "src/routes/invoices.ts",
      "src/routes/parts.ts",
      "src/server.ts",
      "src/services/appointments.ts",
      "src/services/inventory.ts",
      "src/services/invoices.ts",
      "tsconfig.json",
    ]);
  });

  it("no da ningún aviso", () => {
    expect(opened.inventory.diagnostics).toEqual([]);
    expect(project.model.diagnostics).toEqual([]);
    expect(project.model.files.filter(({ status }) => status.kind !== "analyzed")).toEqual([
      expect.objectContaining({ path: "scratch/probar-factura.ts" }),
    ]);
  });

  it("tiene sus endpoints enteros y con quien los atiende", () => {
    expect(project.model.endpoints.map(endpointLine).sort()).toEqual(
      [
        "GET /health -",
        "GET /api/appointments src/routes/appointments.ts#listAppointments",
        "POST /api/appointments src/routes/appointments.ts#createAppointment",
        "POST /api/appointments/:id/complete src/routes/appointments.ts#finishAppointment",
        "DELETE /api/appointments/:id src/routes/appointments.ts#removeAppointment",
        "GET /api/bikes src/routes/bikes.ts#listBikes",
        "GET /api/bikes/:serialNumber src/routes/bikes.ts#findBike",
        "POST /api/bikes src/routes/bikes.ts#registerBike",
        "GET /api/parts src/routes/parts.ts#listParts",
        "GET /api/parts/reorder src/routes/parts.ts#listReorder",
        "GET /api/invoices/:id src/routes/invoices.ts#showInvoice",
        "GET /jobs services/estimates/app/main.py#list_jobs",
        "POST /estimates services/estimates/app/main.py#create_estimate",
        "GET /notices services/notices/NoticeEndpoints.cs#NoticeEndpoints.List",
        "GET /notices/:id services/notices/NoticeEndpoints.cs#NoticeEndpoints.Find",
        "POST /notices services/notices/NoticeEndpoints.cs#NoticeEndpoints.Create",
      ].sort(),
    );
  });

  it("tiene un ciclo de tres servicios", () => {
    const between = project.model.relations
      .filter(({ kind, from }) => kind === "imports" && from.includes("src/services/"))
      .map(relationLine)
      .filter((line) => line.split(" ")[2]?.startsWith("src/services/"));
    expect(between.sort()).toEqual([
      "src/services/appointments.ts imports src/services/invoices.ts",
      "src/services/inventory.ts imports src/services/appointments.ts",
      "src/services/invoices.ts imports src/services/inventory.ts",
    ]);
  });

  it("tiene herencia y una interfaz implementada", () => {
    const inheritance = project.model.relations
      .filter(({ kind }) => kind === "extends" || kind === "implements")
      .map(relationLine);
    expect(inheritance.sort()).toEqual([
      "services/estimates/app/main.py#EstimateRequest extends <BaseModel pydantic>",
      "src/data/store.ts#BikeRepository extends src/data/repository.ts#Repository",
      "src/data/store.ts#PartRepository extends src/data/repository.ts#Repository",
      "src/domain/errors.ts#WorkshopError extends <Error null> inferred",
      "src/domain/invoice-line.ts#InvoiceLine implements src/domain/invoice-line.ts#Billable",
      "src/domain/invoice-line.ts#LaborLine extends src/domain/invoice-line.ts#InvoiceLine",
      "src/domain/invoice-line.ts#PartLine extends src/domain/invoice-line.ts#InvoiceLine",
    ]);
  });

  it("R1: cada servicio tiene una llamada segura entre archivos", () => {
    const calls = project.model.relations
      .filter(({ kind, from }) => kind === "calls" && from.includes("services/estimates/"))
      .concat(
        project.model.relations.filter(
          ({ kind, from }) => kind === "calls" && from.includes("services/notices/"),
        ),
      )
      .map(relationLine);
    expect(calls).toEqual(
      expect.arrayContaining([
        "services/estimates/app/main.py#create_estimate calls services/estimates/app/catalog.py#find_job",
        "services/notices/NoticeEndpoints.cs#NoticeEndpoints.Create calls services/notices/NoticeText.cs#NoticeText.ReadyBike",
      ]),
    );
  });

  it("R1: cada servicio tiene una clase, y funciones con y sin documentar", () => {
    const { symbols } = project.model;
    for (const service of ["services/estimates/", "services/notices/"]) {
      const own = symbols.filter(({ moduleId }) => moduleId.includes(service));
      expect(own.some(({ kind }) => kind === "class")).toBe(true);
      const functions = own.filter(({ kind }) => kind === "function" || kind === "method");
      expect(functions.some(({ doc }) => doc !== null)).toBe(true);
      expect(functions.some(({ doc }) => doc === null)).toBe(true);
    }
  });

  it("tiene cosas documentadas y sin documentar", () => {
    const { coverage, modules, symbols } = project.model;
    const paths = new Map(modules.map(({ id, path }) => [id, path]));
    expect(
      coverage.byModule.map(
        ({ moduleId, documented, total }) => `${paths.get(moduleId)} ${documented}/${total}`,
      ),
    ).toEqual([
      "services/estimates/app/catalog.py 2/3",
      "services/estimates/app/main.py 2/5",
      "services/estimates/app/pricing.py 3/7",
      "services/notices/NoticeBoard.cs 5/6",
      "services/notices/NoticeEndpoints.cs 2/4",
      "services/notices/NoticeText.cs 2/2",
      "src/app.ts 1/1",
      "src/data/repository.ts 3/4",
      "src/data/store.ts 4/8",
      "src/domain/errors.ts 1/1",
      "src/domain/invoice-line.ts 7/9",
      "src/domain/schedule.ts 2/3",
      "src/domain/types.ts 4/6",
      "src/routes/appointments.ts 1/5",
      "src/routes/bikes.ts 1/4",
      "src/routes/invoices.ts 0/2",
      "src/routes/parts.ts 1/3",
      "src/services/appointments.ts 2/5",
      "src/services/inventory.ts 1/2",
      "src/services/invoices.ts 2/3",
    ]);
    expect([coverage.documented, coverage.total]).toEqual([46, 83]);
    const slot = symbols.find(({ name }) => name === "findNextSlot");
    expect(coverage.missing.find(({ symbolId }) => symbolId === slot?.id)?.reasons).toEqual([
      "exported",
      "called",
      "complex",
    ]);
  });

  it("tiene las sobrecargas de una búsqueda", () => {
    const overloads = project.model.symbols.filter(
      ({ qualifiedName }) => qualifiedName === "BikeRepository.lookup",
    );
    expect(overloads.map(({ signature }) => signature)).toEqual([
      "lookup(id: number): Bike",
      "lookup(serialNumber: string): Bike",
      "lookup(key: number | string): Bike",
    ]);
  });
});
