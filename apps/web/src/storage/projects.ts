/**
 * Los proyectos guardados en IndexedDB. Es el único sitio que la toca. Lo ligero va en un almacén y
 * el proyecto entero en otro, para que la lista no cargue proyectos; los dos se escriben y se borran
 * en la misma transacción.
 */
import type { ProjectOrigin, StoredProject } from "@glosa/engine";
import { type DBSchema, type IDBPDatabase, openDB } from "idb";

export const DB_NAME = "glosa";
export const DB_VERSION = 2;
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
  /** Lo cambiado en el README de cada proyecto, con su misma clave. */
  drafts: { key: string; value: unknown };
}

let opening: Promise<IDBPDatabase<Schema>> | undefined;

/** Lo borrado, aquí o en otra pestaña. Los identificadores no se repiten. */
const removed = new Set<string>();
let channel: BroadcastChannel | undefined;
const elsewhere = new Set<(ids: string[]) => void>();

/** Avisa de lo que se borra desde otra pestaña. */
export function onRemovedElsewhere(listener: (ids: string[]) => void): void {
  elsewhere.add(listener);
}

/** Las demás pestañas se enteran de lo borrado antes de que se les ocurra escribir en ello. */
function listen() {
  if (channel || typeof window === "undefined" || typeof BroadcastChannel === "undefined") return;
  channel = new BroadcastChannel(DB_NAME);
  channel.onmessage = ({ data }) => {
    for (const id of data as string[]) removed.add(id);
    for (const listener of elsewhere) listener(data as string[]);
  };
}

function database(): Promise<IDBPDatabase<Schema>> {
  listen();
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
        if (oldVersion < 2) db.createObjectStore("drafts");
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

/**
 * Un borrador sin su proyecto no debería existir. Si queda alguno, se quita al listar: solo se leen
 * las claves.
 */
async function sweepDrafts(db: IDBPDatabase<Schema>): Promise<void> {
  const transaction = db.transaction(["projects", "drafts"], "readwrite");
  const [projects, drafts] = await Promise.all([
    transaction.objectStore("projects").getAllKeys(),
    transaction.objectStore("drafts").getAllKeys(),
  ]);
  const kept = new Set(projects);
  const orphans = drafts.filter((key) => !kept.has(key));
  await Promise.all([
    ...orphans.map((key) => transaction.objectStore("drafts").delete(key)),
    transaction.done,
  ]);
}

/** Los más recientes primero. Lanza si no se puede usar la base. */
export async function listProjects(): Promise<ListEntry[]> {
  const db = await database();
  // Que la limpieza falle no quita la lista.
  await sweepDrafts(db).catch(() => {});
  const entries = (await db.getAll("projects")).map(readEntry);
  const when = (entry: ListEntry) => ("savedAt" in entry ? entry.savedAt : 0);
  return entries.sort((a, b) => when(b) - when(a));
}

/** Sin comprobar: lo valida el worker. `undefined`: ya no está. */
export async function readContent(id: string): Promise<unknown> {
  const db = await database();
  return db.get("contents", id);
}

const deletionListeners = new Set<(id: string | null) => void>();

/** Avisa tras borrar desde esta pestaña. `null`: todo. */
export function onDeleted(listener: (id: string | null) => void): void {
  deletionListeners.add(listener);
}

function announceDeleted(id: string | null, ids: string[]) {
  for (const gone of ids) removed.add(gone);
  channel?.postMessage(ids);
  for (const listener of deletionListeners) listener(id);
}

export async function deleteProject(id: string): Promise<void> {
  const db = await database();
  const transaction = db.transaction(["projects", "contents", "drafts"], "readwrite");
  await Promise.all([
    transaction.objectStore("projects").delete(id),
    transaction.objectStore("contents").delete(id),
    transaction.objectStore("drafts").delete(id),
    transaction.done,
  ]);
  announceDeleted(id, [id]);
}

export async function deleteAllProjects(): Promise<void> {
  const db = await database();
  const transaction = db.transaction(["projects", "contents", "drafts"], "readwrite");
  const [ids] = await Promise.all([
    transaction.objectStore("projects").getAllKeys(),
    transaction.objectStore("projects").clear(),
    transaction.objectStore("contents").clear(),
    transaction.objectStore("drafts").clear(),
    transaction.done,
  ]);
  announceDeleted(null, ids);
}

/** Sin comprobar: lo valida quien lo usa. `undefined`: no hay. */
export async function readDraft(id: string): Promise<unknown> {
  const db = await database();
  return db.get("drafts", id);
}

/**
 * `false`: el proyecto ya no está guardado, y no queda borrador. La escritura sale entera y con
 * `commit`, sin esperar ninguna respuesta: al recargar o cerrar no hay tiempo, y esperarla perdería lo
 * último escrito. De lo borrado en otra pestaña llega un aviso; si aún no ha llegado, lo escrito se
 * quita después y, si la página se va antes, en el siguiente listado.
 */
export async function saveDraft(id: string, draft: unknown): Promise<boolean> {
  const db = await database();
  if (removed.has(id)) return false;
  const transaction = db.transaction(["projects", "drafts"], "readwrite");
  const found = transaction.objectStore("projects").count(id);
  const written = transaction.objectStore("drafts").put(draft, id);
  transaction.commit();
  const [projects] = await Promise.all([found, written, transaction.done]);
  if (projects > 0) return true;
  removed.add(id);
  await db.delete("drafts", id);
  return false;
}

export const storage = {
  newId: () => crypto.randomUUID() as string,
  save: saveProject,
  read: readContent,
};

export type ProjectStorage = typeof storage;
