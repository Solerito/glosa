// Un endpoint en una línea. Aparte, sin ayudantes: también lo usa `scripts/expected-fixtures.mjs`.
import type { Endpoint } from "../src";

/** `GET /users a.ts#list`; con `?` si es `inferred` y `-` si no se sabe quién atiende. */
export const endpointLine = ({ method, path, confidence, handlerId }: Endpoint) =>
  [
    method,
    path,
    handlerId === null ? "-" : handlerId.slice(2).replace(/~0$/, ""),
    ...(confidence === "exact" ? [] : ["?"]),
  ].join(" ");
