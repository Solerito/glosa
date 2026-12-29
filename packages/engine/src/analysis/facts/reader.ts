// Lo que es un lector de manifiestos. Añadir un tipo de manifiesto es escribir uno y ponerlo en la
// lista de `manifests.ts`; los demás no se tocan.
import type { FilePath, ProjectFacts, Span } from "../../model/project";

export type SingleKey = "name" | "description" | "license" | "existingReadme";
export type ListKey = Exclude<keyof ProjectFacts, SingleKey | "structure">;
export type ValueOf<K extends ListKey> = Extract<
  ProjectFacts[K],
  { status: "found" }
>["items"][number]["value"];

export interface Claim<T> {
  value: T;
  /** `null`: el trozo vacío del principio, porque la línea no se sabe o basta con que exista. */
  span: Span | null;
}

/** Lo que un archivo dice del proyecto. */
export type Claims = { [K in SingleKey]?: Claim<string>[] } & {
  [K in ListKey]?: Claim<ValueOf<K>>[];
} & {
  /** No es un dato: un `include` de Compose, que no se sigue y se dice. */
  includes?: Claim<true>[];
  /** Las de `Directory.Packages.props`, para quien referencia sin versión. */
  packageVersions?: Claim<{ id: string; version: string | null; conditional?: true }>[];
  /** Si un `.csproj` o un `Directory.Packages.props` piden o apagan la gestión central. */
  centralManagement?: Claim<boolean>[];
};

/** ¿Lleva dentro el nombre de una clave? El juez es de `security`: lo pone quien une las piezas. */
export type KeyJudge = (name: string) => boolean;

export interface ManifestSource {
  path: FilePath;
  text: string;
  /** Sin él, todo nombre puede ser de una clave. */
  isKeyName?: KeyJudge;
}

interface BaseReader {
  /** Los nombres que busca, para decir dónde se miró si no hay ninguno. */
  names: readonly string[];
  /** `name`, en minúsculas y sin carpetas. */
  matches: (name: string) => boolean;
  gives: readonly (keyof ProjectFacts)[];
  /** Describe una parte del proyecto: cuenta para los datos sueltos y para la estructura. */
  describesProject?: true;
  rootOnly?: true;
  /** Cuenta aunque esté saltado como generado, como un archivo de bloqueo. */
  countsGenerated?: true;
}

export type ManifestReader = BaseReader &
  (
    | {
        /** `null` si el archivo está roto. */
        read: (source: ManifestSource) => Claims | null;
        exists?: never;
      }
    /** No se lee: basta con que esté. */
    | { read?: never; exists: (path: FilePath) => Claims }
  );
