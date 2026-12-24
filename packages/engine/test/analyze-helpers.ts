// Analiza proyectos escritos en la prueba, o los de `fixtures/`, como lo haría el worker.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  type AnalyzeRequest,
  type AnalyzeResult,
  analyzeProject,
  type CodeParser,
  createCodeParser,
  languageAdapters,
  type OpenedInput,
  openInput,
  type ProjectOrigin,
  type StoredProject,
} from "../src";
import { nodeHost } from "./node-host";

export const parser: CodeParser = createCodeParser(nodeHost);

export const sha256 = async (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

const FOLDER: ProjectOrigin = { kind: "folder", folderName: "demo" };

export async function open(
  files: Record<string, string | Uint8Array>,
  origin: ProjectOrigin = FOLDER,
): Promise<OpenedInput> {
  const opened = await openInput(
    {
      kind: "files",
      origin,
      files: Object.entries(files).map(([path, data]) => ({ path, data: new Blob([data]) })),
      omittedFolders: [],
    },
    languageAdapters,
  );
  if (!opened.ok) throw new Error(opened.code);
  return opened.project;
}

export function request(input: OpenedInput, rest: Partial<AnalyzeRequest> = {}): AnalyzeRequest {
  return {
    input,
    overrides: [],
    avoid: { files: [], grammars: [] },
    parser,
    hash: sha256,
    now: () => 0,
    signal: { aborted: false },
    onProgress: () => undefined,
    ...rest,
  };
}

export function projectOf(result: AnalyzeResult): StoredProject {
  if (result.status !== "done") throw new Error(JSON.stringify(result));
  return result.project;
}

export async function analyze(
  files: Record<string, string | Uint8Array>,
  rest: Partial<AnalyzeRequest> = {},
  origin?: ProjectOrigin,
): Promise<StoredProject> {
  return projectOf(await analyzeProject(request(await open(files, origin), rest)));
}

const PROJECTS = fileURLToPath(new URL("../../../fixtures/projects", import.meta.url));

export const fixtureProjects = (): string[] => readdirSync(PROJECTS);

export function fixtureFiles(name: string): Record<string, string> {
  const root = `${PROJECTS}/${name}`;
  const files: Record<string, string> = {};
  for (const entry of readdirSync(root, { recursive: true, encoding: "utf8" })) {
    const path = entry.replaceAll("\\", "/");
    if (path === "expected.json") continue;
    try {
      files[path] = readFileSync(`${root}/${path}`, "utf8").replaceAll("\r\n", "\n");
    } catch {
      // Una carpeta.
    }
  }
  return files;
}
