/**
 * Qué es un repositorio de GitHub. Puro y sin imports: lo comparten el formulario y la ruta, que
 * valida por su cuenta todo lo que recibe.
 */

/** El de `PLAN.md` 4.5. */
export const MAX_REPO_BYTES = 40 * 1024 * 1024;
export const REPO_TIMEOUT_MS = 55_000;

export type RepoErrorCode =
  | "invalid-request"
  | "forbidden"
  | "not-found"
  | "too-large"
  | "timeout"
  | "unavailable"
  | "rate-limited";

export interface RepoRequest {
  owner: string;
  repo: string;
  /** `null`: la rama por defecto. */
  ref: string | null;
}

const OWNER = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;
const REPO = /^[A-Za-z0-9._-]{1,100}$/;
const MAX_REF = 255;
// biome-ignore lint/suspicious/noControlCharactersInRegex: Git los prohíbe en una rama.
const REF_FORBIDDEN = /[\u0000-\u0020\u007f~^:?*[\\]|\.\.|@\{|\/\/|^\/|\/$|\.$/;

export const isOwner = (value: string) => OWNER.test(value);

export const isRepo = (value: string) => REPO.test(value) && value !== "." && value !== "..";

/** Las reglas de `git check-ref-format`. */
export function isRef(value: string): boolean {
  if (value.length === 0 || value.length > MAX_REF || value === "@") return false;
  // Un sustituto suelto no se puede codificar en una URL.
  if (REF_FORBIDDEN.test(value) || !value.isWellFormed()) return false;
  return value.split("/").every((part) => !part.startsWith(".") && !part.endsWith(".lock"));
}

function decode(segments: string[]): string | null {
  try {
    return segments.map(decodeURIComponent).join("/");
  } catch {
    return null;
  }
}

/**
 * En `/tree/a/b` no se sabe si `b` es una carpeta: se propone el trozo más largo que pueda ser una
 * rama, y se puede cambiar. `a/.github` o `a/My Folder` dan `a`.
 */
function longestRef(segments: string[]): string | null {
  const parts: string[] = [];
  let longest: string | null = null;
  for (const segment of segments) {
    const part = decode([segment]);
    if (part === null) break;
    parts.push(part);
    const ref = parts.join("/");
    if (isRef(ref)) longest = ref;
  }
  return longest;
}

function build(owner: string, name: string, ref: string | null): RepoRequest | null {
  const repo = name.replace(/\.git$/i, "");
  if (!isOwner(owner) || !isRepo(repo) || (ref !== null && !isRef(ref))) return null;
  return { owner, repo, ref };
}

/**
 * Lo que alguien pega en el campo; `null`, no es un repositorio de GitHub. Se parte a mano: `URL`
 * resolvería los `..` y aceptaría usuario y puerto.
 */
export function parseRepoAddress(input: string): RepoRequest | null {
  const text = input.trim();
  const ssh = /^git@github\.com:([^/]+)\/([^/]+?)\/?$/i.exec(text);
  if (ssh) return build(ssh[1] as string, ssh[2] as string, null);

  const path = (text.split(/[?#]/, 1)[0] as string).replace(/\/+$/, "");
  const url = /^(?:https:\/\/)?(?:www\.)?github\.com\/(.*)$/i.exec(path);
  const parts = (url ? (url[1] as string) : path).split("/");
  const [owner = "", name = "", kind, ...rest] = parts;
  if (kind === undefined) return build(owner, name, null);
  // Sin el dominio solo vale `dueño/repositorio`.
  if (!url || rest.length === 0) return null;
  if (kind === "tree") {
    const ref = longestRef(rest);
    return ref === null ? null : build(owner, name, ref);
  }
  if (kind === "blob") {
    const ref = decode(rest.slice(0, 1));
    return ref === null ? null : build(owner, name, ref);
  }
  const [sha = ""] = rest;
  if (kind !== "commit" || rest.length !== 1 || !/^[0-9a-f]{7,64}$/i.test(sha)) return null;
  return build(owner, name, sha);
}
