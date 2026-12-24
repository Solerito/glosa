// Lo que dice un archivo solo con existir: no se lee.
import { managerClaims } from "./known";
import type { ManifestReader } from "./reader";

const LOCK_FILES = new Map([
  ["package-lock.json", "npm"],
  ["npm-shrinkwrap.json", "npm"],
  ["pnpm-lock.yaml", "pnpm"],
  ["yarn.lock", "yarn"],
  ["bun.lock", "bun"],
  ["bun.lockb", "bun"],
  ["uv.lock", "uv"],
  ["poetry.lock", "poetry"],
  ["pdm.lock", "pdm"],
]);

export const lockFile: ManifestReader = {
  names: [...LOCK_FILES.keys()],
  matches: (name) => LOCK_FILES.has(name),
  countsGenerated: true,
  gives: ["packageManager", "install"],
  exists(path) {
    const name = path.slice(path.lastIndexOf("/") + 1).toLowerCase();
    return managerClaims(LOCK_FILES.get(name) ?? "", null, null);
  },
};

/** `Dockerfile.md` habla de uno; `Dockerfile.dockerignore` lo acompaña. */
const NOT_DOCKERFILE = /\.(?:md|markdown|txt|rst|adoc|dockerignore)$/;

export const dockerfile: ManifestReader = {
  names: ["Dockerfile"],
  matches: (name) =>
    name === "dockerfile" ||
    name.endsWith(".dockerfile") ||
    (name.startsWith("dockerfile.") && !NOT_DOCKERFILE.test(name)),
  gives: ["docker"],
  exists: (path) => ({ docker: [{ value: { kind: "dockerfile", name: path }, span: null }] }),
};

export const readme: ManifestReader = {
  names: ["README.md"],
  matches: (name) => name === "readme.md",
  rootOnly: true,
  gives: ["existingReadme"],
  exists: (path) => ({ existingReadme: [{ value: path, span: null }] }),
};
