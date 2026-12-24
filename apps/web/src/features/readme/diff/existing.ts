/** El README que ya tenía el proyecto: si se puede leer y, si no, por qué. */
import type { FailReason, SkipReason, StoredProject } from "@glosa/engine";

export type ExistingReadme =
  | { status: "none" }
  | { status: "read"; path: string; text: string; hasSecret: boolean; hasBadBytes: boolean }
  | {
      status: "unreadable";
      paths: string[];
      reason: "conflict" | "missing" | SkipReason | FailReason;
    };

/** El de la raíz, como el que cuenta el motor. */
const IS_README = /^readme\.md$/i;

export function findReadme(
  { model, sources }: StoredProject,
  hasSecret: (text: string) => boolean,
): ExistingReadme {
  const fact = model.facts.existingReadme;
  if (fact.status === "conflict") {
    const paths = fact.options.map(({ value }) => value);
    return { status: "unreadable", paths, reason: "conflict" };
  }
  // Excluido o ignorado no cuenta como dato, pero sigue en la lista de archivos.
  const path =
    fact.status === "found"
      ? fact.value
      : model.files.find((file) => IS_README.test(file.path))?.path;
  if (path === undefined) return { status: "none" };
  const text = sources.find(([other]) => other === path)?.[1];
  if (text !== undefined) {
    // U+FFFD: había bytes que no eran UTF-8 y ya no se pueden devolver como estaban.
    const hasBadBytes = text.includes("\uFFFD");
    return { status: "read", path, text, hasSecret: hasSecret(text), hasBadBytes };
  }
  const status = model.files.find((file) => file.path === path)?.status;
  const reason = status && "reason" in status ? status.reason : "missing";
  return { status: "unreadable", paths: [path], reason };
}
