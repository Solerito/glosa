/**
 * Los proyectos guardados en IndexedDB. Es el único sitio que la toca. Lo ligero va en un almacén y
 * el proyecto entero en otro, para que la lista no cargue proyectos; los dos se escriben y se borran
 * en la misma transacción.
 */
import type { ProjectOrigin, StoredProject } from "@glosa/engine";
import { type DBSchema, type IDBPDatabase, openDB } from "idb";

export const DB_NAME = "glosa";
export const DB_VERSION = 1;
/** Abrir no debería tardar: si no contesta, se sigue sin guardar. */
const OPEN_TIME_MS = 10_000;

export interface SavedProject {
  id: string;
  name: string;
  origin: ProjectOrigin;
  savedAt: number;
  /** Caracteres del código guardado. */
  size: number;
}

/** Una ficha de la lista que no se entiende: solo se puede borrar. */
export type ListEntry = SavedProject | { id: string; damaged: true };

export type SaveFailure = "quota" | "unavailable" | "too-large";

/**
 * Más grande no se intenta: copiarlo para guardarlo agota la memoria y cierra la pestaña. Medido en
 * Chromium: con 120.000 símbolos se guarda; con 240.000, no.
 */
export const MAX_SAVED_ITEMS = 150_000;
export const MAX_SAVED_CHARS = 60_000_000;

interface Schema extends DBSchema {
  projects: { key: string; value: unknown };
  contents: { key: string; value: unknown };
}

let opening: Promise<IDBPDatabase<Schema>> | undefined;

function database(): Promise<IDBPDatabase<Schema>> {
  if (opening) return opening;
  const created = new Promise<IDBPDatabase<Schema>>((resolve, reject) => {
    const forget = () => {
      if (opening === created) opening = undefined;
    };
    let abandoned = false;
    const giveUp = () => {
      abandoned = true;
      forget();
      reject(new Error("unavailable"));
    };
    const timer = setTimeout(giveUp, OPEN_TIME_MS);
    openDB<Schema>(DB_NAME, DB_VERSION, {
      // Cada versión añade lo suyo: nunca se rehace lo que ya hay.
      upgrade(db, oldVersion) {
        if (oldVersion < 1) {
          db.createObjectStore("projects", { keyPath: "id" });
          db.createObjectStore("contents");
        }
      },
      // Otra pestaña con una versión vieja no suelta la base.
      blocked: giveUp,
      // Otra pestaña trae una versión nueva: se suelta para no bloquearla.
      blocking: (_current, _next, event) => {
        (event.target as IDBDatabase).close();
        forget();
      },
      terminated: forget,
    }).then(
      (db) => {
        clearTimeout(timer);
        if (abandoned) db.close();
        else resolve(db);
      },
      (error: unknown) => {
        clearTimeout(timer);
        forget();
        reject(error);
      },
    );
  });
  opening = created;
  return created;
}

const isQuota = (error: unknown) =>
  error instanceof DOMException && error.name === "QuotaExceededError";

export async function saveProject(
  id: string,
  project: StoredProject,
): Promise<{ ok: true } | { ok: false; reason: SaveFailure }> {
  try {
    const { name, origin, symbols, relations } = project.model;
    const size = project.sources.reduce((total, [, text]) => total + text.length, 0);
    if (symbols.length + relations.length > MAX_SAVED_ITEMS || size > MAX_SAVED_CHARS) {
      return { ok: false, reason: "too-large" };
    }
    const db = await database();
    const transaction = db.transaction(["projects", "contents"], "readwrite");
    const meta: SavedProject = { id, name, origin, savedAt: Date.now(), size };
    const writes: Promise<unknown>[] = [];
    try {
      writes.push(transaction.objectStore("projects").add(meta));
      writes.push(transaction.objectStore("contents").add(project, id));
      // Guardado solo cuando la transacción acaba entera.
      await Promise.all([...writes, transaction.done]);
    } catch (error) {
      // Sin sitio, el navegador aborta la transacción: el motivo queda en ella.
      const reason = isQuota(error) || isQuota(transaction.error) ? "quota" : "unavailable";
      for (const pending of [...writes, transaction.done]) pending.catch(() => {});
      // Si la segunda escritura ni se llega a pedir, la primera se confirmaría sola.
      try {
        transaction.abort();
      } catch {
        // Ya estaba abortada.
      }
      return { ok: false, reason };
    }
    return { ok: true };
  } catch (error) {
    return { ok: false, reason: isQuota(error) ? "quota" : "unavailable" };
  }
}

function readEntry(value: unknown): ListEntry {
  const { id, name, origin, savedAt, size } = (value ?? {}) as Record<string, unknown>;
  const { kind, fileName, folderName, owner, repo, ref } = (origin ?? {}) as Record<
    string,
    unknown
  >;
  const texts = (...values: unknown[]) => values.every((text) => typeof text === "string");
  const known =
    (kind === "zip" && texts(fileName)) ||
    (kind === "folder" && texts(folderName)) ||
    (kind === "github" && texts(owner, repo, ref)) ||
    kind === "sample";
  // Una fecha fuera de rango no se puede pintar: la ficha está dañada.
  const dated = typeof savedAt === "number" && Number.isFinite(new Date(savedAt).getTime());
  return known && typeof name === "string" && dated && Number.isFinite(size)
    ? ({ id, name, origin, savedAt, size } as SavedProject)
    : { id: String(id), damaged: true };
}

/** Los más recientes primero. Lanza si no se puede usar la base. */
export async function listProjects(): Promise<ListEntry[]> {
  const db = await database();
  const entries = (await db.getAll("projects")).map(readEntry);
  const when = (entry: ListEntry) => ("savedAt" in entry ? entry.savedAt : 0);
  return entries.sort((a, b) => when(b) - when(a));
}

/** Sin comprobar: lo valida el worker. `undefined`: ya no está. */
export async function readContent(id: string): Promise<unknown> {
  const db = await database();
  return db.get("contents", id);
}

export async function deleteProject(id: string): Promise<void> {
  const db = await database();
  const transaction = db.transaction(["projects", "contents"], "readwrite");
  await Promise.all([
    transaction.objectStore("projects").delete(id),
    transaction.objectStore("contents").delete(id),
    transaction.done,
  ]);
}

export async function deleteAllProjects(): Promise<void> {
  const db = await database();
  const transaction = db.transaction(["projects", "contents"], "readwrite");
  await Promise.all([
    transaction.objectStore("projects").clear(),
    transaction.objectStore("contents").clear(),
    transaction.done,
  ]);
}

export const storage = {
  newId: () => crypto.randomUUID() as string,
  save: saveProject,
  read: readContent,
};

export type ProjectStorage = typeof storage;
