import { followViewLink, routeHref } from "../../navigation/fragment";
import { diagramTexts as texts } from "../../texts/es-diagrams";
import { KINDS, type Kind, type Params, targetFor } from "./params";

/**
 * Los cinco diagramas, cada uno con su nota: en ancho, debajo de cada nombre; en estrecho, solo la
 * del elegido, debajo de todos.
 */
export function TypeNav({
  params,
  folders,
}: {
  params: Params;
  folders: (kind: Kind) => readonly string[];
}) {
  /** A otro tipo solo viaja la carpeta si allí también está; la función, a ninguno. */
  const to = (kind: Kind) => {
    if (kind === params.kind) return targetFor(params);
    const { folder } = params;
    const kept = folder !== null && folders(kind).includes(folder) ? folder : null;
    return targetFor({ ...params, kind, folder: kept, symbol: null });
  };
  return (
    <nav aria-label={texts.typeNav} className="space-y-2">
      <ul className="dg-types">
        {KINDS.map(({ kind }) => (
          <li key={kind}>
            <a
              href={routeHref(to(kind))}
              aria-current={params.kind === kind ? "page" : undefined}
              aria-describedby={`dg-gloss-${kind}`}
              onClick={followViewLink}
              className="dg-type"
            >
              {texts.typeNames[kind]}
            </a>
            <span id={`dg-gloss-${kind}`} className="dg-gloss">
              {texts.glosses[kind]}
            </span>
          </li>
        ))}
      </ul>
      <p className="dg-gloss-current text-faded" aria-hidden="true">
        {texts.glosses[params.kind]}
      </p>
    </nav>
  );
}
