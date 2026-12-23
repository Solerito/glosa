// Los proyectos de `fixtures/projects`, con sus subcarpetas. Lo usan las pruebas y el script que
// escribe los `expected.json`.
import { readdirSync, readFileSync } from "node:fs";

export const FIXTURES = new URL("../../../fixtures/", import.meta.url);

/** El texto de cada archivo de una carpeta de `fixtures`, por su ruta dentro de ella. */
export function readFolder(folder: string): Record<string, string> {
  const root = new URL(`${folder}/`, FIXTURES);
  const paths = readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name !== "expected.json")
    .map((entry) => {
      const parent = entry.parentPath.replaceAll("\\", "/");
      const inside = parent.slice(parent.lastIndexOf(folder) + folder.length + 1);
      return inside === "" ? entry.name : `${inside.replace(/\/$/, "")}/${entry.name}`;
    });
  return Object.fromEntries(
    paths.sort().map((path) => [path, readFileSync(new URL(path, root), "utf8")]),
  );
}
