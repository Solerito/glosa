// Los hechos del proyecto (2.1): elige los archivos que cuentan, pasa cada uno a su lector y junta
// lo que dicen. No sabe qué hay dentro de ningún manifiesto.
import { LANGUAGE_NAMES } from "../../model/conventions";
import type { Diagnostic, FilePath, FileRecord, ProjectFacts } from "../../model/project";
import { withOnDemand } from "./compose";
import { withCentralVersions } from "./csproj";
import { languageClaim, MANAGERS } from "./known";
import {
  byDepth,
  counts,
  isGenerated,
  isSecret,
  type Looked,
  manifestEntries,
  READERS,
  readAll,
} from "./manifests";
import { folderOf, type LookedIn, listFact, type Sourced, singleFact } from "./merge";
import type { Claim, Claims, KeyJudge, ListKey, SingleKey, ValueOf } from "./reader";
import { hideScriptValues } from "./script-values";
import { coversLicense } from "./spdx";
import { structureFact } from "./structure";
import { emptySpan } from "./text";
import { hideUrlUsers } from "./url-users";

export interface FactsInput {
  files: readonly FileRecord[];
  /** El texto de lo que se ha leído. */
  sources: ReadonlyMap<FilePath, string>;
  /** Tapa las claves de un texto de ese archivo y las cuenta. */
  redact: (path: FilePath, text: string) => string;
  isKeyName?: KeyJudge;
}

/** Lo que dicen de un dato los archivos, con las claves tapadas. */
function collect<T>(
  looked: readonly Looked[],
  claimsIn: (claims: Claims) => Claim<T>[] | undefined,
  clean: (path: FilePath, value: T) => T | null,
): Sourced<T>[] {
  return looked.flatMap(({ path, claims }) =>
    (claimsIn(claims) ?? []).flatMap(({ value, span }) => {
      const cleaned = clean(path, value);
      return cleaned === null
        ? []
        : [{ value: cleaned, source: { path, span: span ?? emptySpan() } }];
    }),
  );
}

/**
 * Quita lo que no añade nada: una mención sin versión cuando hay otra que la da. Un lenguaje es del
 * proyecto entero; una dependencia, de su carpeta.
 */
function withoutBareVersions(stack: Sourced<ValueOf<"stack">>[]): Sourced<ValueOf<"stack">>[] {
  const id = ({ value: { kind, name }, source }: Sourced<ValueOf<"stack">>) =>
    JSON.stringify([kind, name, kind === "language" ? "" : folderOf(source.path)]);
  const versioned = new Set(
    stack.flatMap((claim) => (claim.value.version === null ? [] : [id(claim)])),
  );
  return stack.filter((claim) => claim.value.version !== null || !versioned.has(id(claim)));
}

/** Lo mismo con las pruebas: sin script no añade nada si en su carpeta se sabe cuál la lanza. */
function withoutBareScripts(tests: Sourced<ValueOf<"tests">>[]): Sourced<ValueOf<"tests">>[] {
  const id = ({ value, source }: Sourced<ValueOf<"tests">>) =>
    JSON.stringify([value.framework, folderOf(source.path)]);
  const launched = new Set(tests.flatMap((one) => (one.value.script === null ? [] : [id(one)])));
  return tests.filter((one) => one.value.script !== null || !launched.has(id(one)));
}

/** Un archivo de bloqueo confirma el gestor que un `package.json` de su carpeta da con versión. */
function withFolderVersions(
  managers: Sourced<ValueOf<"packageManager">>[],
): Sourced<ValueOf<"packageManager">>[] {
  const id = ({ value, source }: Sourced<ValueOf<"packageManager">>) =>
    JSON.stringify([folderOf(source.path), value.name]);
  const versions = new Map(
    managers.flatMap((claim) =>
      claim.value.version === null ? [] : [[id(claim), claim.value.version] as const],
    ),
  );
  return managers.map((claim) => {
    const version = claim.value.version ?? versions.get(id(claim)) ?? null;
    return { ...claim, value: { ...claim.value, version } };
  });
}

/** Un `LICENSE` de una licencia que el manifiesto ya nombra no la contradice: manda el manifiesto. */
function mergeLicense(declared: Sourced<string>[], written: Sourced<string>[]): Sourced<string>[] {
  const confirmed = written.map((claim) => {
    const named = declared.find(({ value }) => coversLicense(value, claim.value));
    return named ? { ...claim, value: named.value } : claim;
  });
  return [...declared, ...confirmed];
}

/** Los lenguajes de los archivos analizados, cada uno con su primer archivo. */
function analyzedLanguages(files: readonly FileRecord[]): Sourced<ValueOf<"stack">>[] {
  const first = new Map<string, FilePath>();
  for (const { path, language, status } of files) {
    const isAnalyzed = status.kind === "analyzed" || status.kind === "partial";
    if (!isAnalyzed || language === null) continue;
    const name = LANGUAGE_NAMES.get(language) ?? language;
    if (!first.has(name)) first.set(name, path);
  }
  return [...first].map(([name, path]) => ({
    value: languageClaim(name).value,
    source: { path, span: emptySpan() },
  }));
}

export function extractFacts({ files, sources, redact, isKeyName }: FactsInput): {
  facts: ProjectFacts;
  diagnostics: Diagnostic[];
} {
  const counted = files.filter(counts).sort(byDepth);
  const entries = manifestEntries(counted);
  const { looked: read, diagnostics } = readAll(entries, sources, isKeyName);
  const paths = files.map(({ path }) => path);
  const versioned = withCentralVersions(read, paths, sources);
  const looked = withOnDemand(versioned, new Set(entries.map(({ file }) => file.path)));
  // Lo de prueba no habla del proyecto, salvo de con qué se prueba.
  const own = counted.filter((file) => !file.isTest);
  const ownLooked = looked.filter(({ isTest }) => !isTest);

  const clean = (path: FilePath, text: string) => hideUrlUsers(redact(path, text));
  const cleanFields = <T extends object>(path: FilePath, value: T): T =>
    Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        typeof item === "string" ? clean(path, item) : item,
      ]),
    ) as T;
  /** Un nombre con una clave dentro no sirve tapado: se descarta. */
  const untouched = <T extends { name: string }>(path: FilePath, value: T): T | null =>
    clean(path, value.name) === value.name ? value : null;

  // Los datos sueltos, solo de la raíz; si allí no hay manifiesto, del único que haya.
  const manifests = entries.filter(({ file, reader }) => reader.describesProject && !file.isTest);
  const rooted = manifests.filter(({ file }) => !file.path.includes("/"));
  const onlyOne = manifests.length === 1 ? manifests : [];
  const chosen = new Set((rooted.length > 0 ? rooted : onlyOne).map(({ file }) => file.path));
  const speaking = ownLooked.filter(({ path, reader }) => reader.rootOnly || chosen.has(path));

  const soughtFor = (key: keyof ProjectFacts) =>
    READERS.filter((reader) => reader.gives.includes(key)).flatMap((reader) => reader.names);
  const lookedFor = (key: keyof ProjectFacts, among: readonly Looked[]): LookedIn => {
    const paths = among.filter(({ reader }) => reader.gives.includes(key)).map(({ path }) => path);
    return paths.length > 0 ? { lookedIn: paths } : { lookedIn: soughtFor(key), sought: true };
  };

  const said = (key: SingleKey, among: readonly Looked[]) =>
    collect(among, (claims) => claims[key], key === "existingReadme" ? (_, path) => path : clean);
  const single = (key: SingleKey, claims = said(key, speaking)) =>
    singleFact(claims, lookedFor(key, speaking));
  const licenses = mergeLicense(
    said(
      "license",
      speaking.filter(({ reader }) => reader.describesProject),
    ),
    said(
      "license",
      speaking.filter(({ reader }) => !reader.describesProject),
    ),
  );

  const among = (key: ListKey) => (key === "tests" ? looked : ownLooked);
  const all = <K extends ListKey>(
    key: K,
    cleaned: (path: FilePath, value: ValueOf<K>) => ValueOf<K> | null,
  ) => collect(among(key), (claims) => claims[key] as Claim<ValueOf<K>>[] | undefined, cleaned);
  const list = <K extends ListKey>(
    key: K,
    claims: Sourced<ValueOf<K>>[],
    subject?: (value: ValueOf<K>) => string | null,
  ) => listFact(claims, lookedFor(key, among(key)), subject);

  const variables = all("environment", untouched);
  const examples = new Set(
    variables.flatMap(({ value }) => (value.hasExample ? [value.name] : [])),
  );
  const ecosystems = new Map(
    [...MANAGERS.values()].map(({ install, ecosystem }) => [install, ecosystem]),
  );

  const folderManifests = new Map<string, FilePath>();
  for (const { file } of manifests) {
    const folder = folderOf(file.path);
    if (folder !== "" && !folderManifests.has(folder)) folderManifests.set(folder, file.path);
  }
  // La estructura cita el primero: los secretos, al final para no citarlos si hay otro.
  const contents = own
    .filter((file) => !isGenerated(file))
    .sort((a, b) => Number(isSecret(a)) - Number(isSecret(b)) || (a.path < b.path ? -1 : 1));

  const facts: ProjectFacts = {
    name: single("name"),
    description: single("description"),
    license: single("license", licenses),
    existingReadme: single("existingReadme"),
    stack: list(
      "stack",
      withoutBareVersions([...analyzedLanguages(own), ...all("stack", cleanFields)]),
      ({ kind, name }) => `${kind} ${name}`,
    ),
    requirements: list("requirements", all("requirements", cleanFields), ({ name }) => name),
    packageManager: list(
      "packageManager",
      withFolderVersions(all("packageManager", cleanFields)),
      ({ name }) => MANAGERS.get(name)?.ecosystem ?? null,
    ),
    install: list(
      "install",
      all("install", (_, command) => command),
      (command) => ecosystems.get(command) ?? null,
    ),
    scripts: list(
      "scripts",
      all("scripts", (path, { name, command }) => ({
        name: clean(path, name),
        command: hideScriptValues(clean(path, command)),
      })),
      ({ name }) => name,
    ),
    environment: list(
      "environment",
      variables.filter(({ value }) => value.hasExample || !examples.has(value.name)),
    ),
    docker: list(
      "docker",
      // El nombre de un Dockerfile es su ruta, que ya está en `files`.
      all("docker", (path, value) =>
        value.kind === "dockerfile" ? value : untouched(path, value),
      ),
    ),
    tests: list("tests", withoutBareScripts(all("tests", cleanFields))),
    structure: structureFact(contents, folderManifests),
  };
  for (const { path, claims } of ownLooked) {
    for (const { span } of claims.includes ?? []) {
      diagnostics.push({
        severity: "info",
        code: "limit-reached",
        params: { limit: "compose-include", path },
        at: { path, span },
      });
    }
  }
  return { facts, diagnostics };
}
