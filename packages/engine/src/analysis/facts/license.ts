// La licencia por el texto de `LICENSE*`. Solo vale el texto propio de la licencia: que la nombre, la
// niegue o la ofrezca a elegir no dice cuál es la del proyecto.
import type { Span } from "../../model/project";
import type { Claims, ManifestReader } from "./reader";
import { linesOf, spansOf } from "./text";

const has = (text: string, ...phrases: string[]) => phrases.every((part) => text.includes(part));

/** El título, al empezar, de las que se citan unas a otras. */
const GNU =
  /^(?:the )?gnu (affero |lesser |library )?general public license,? version (\d(?:\.\d)?)/;
const GNU_PREFIX = new Map([
  ["affero ", "AGPL"],
  ["lesser ", "LGPL"],
  ["library ", "LGPL"],
]);
const GNU_BODY = "everyone is permitted to copy and distribute verbatim copies";

/** Lo que puede ir delante del cuerpo de una licencia que se copia entera: título y autoría. */
const HEADING =
  /^(?:\(?(?:the )?(?:mit|isc|bsd|x11|expat|new bsd|modified bsd|simplified bsd|[23]-clause bsd)\b[^.:]{0,40}\blicen[sc]e(?: \((?:mit|isc)\))?\)?|(?:the )?licen[sc]e|(?:copyright|\(c\)|©|all rights reserved|spdx-license-identifier)\b.*|[-_]{3,})$/;

interface License {
  /** Su cuerpo, esté donde esté: dos distintos en un archivo no dan dato. */
  body: string;
  /** `null` si el cuerpo está pero el texto no es el de la licencia. */
  id: (flat: string, lines: string[]) => string | null;
  /** Lo que se busca para citar su línea. */
  title: string[];
}

/** Si delante de la línea que empieza el cuerpo no hay más que título y autoría. */
function opensWith(lines: string[], start: string): boolean {
  for (const line of lines) {
    if (line.startsWith(start)) return true;
    if (line !== "" && !HEADING.test(line)) return false;
  }
  return false;
}

const LICENSES: License[] = [
  {
    body: "permission is hereby granted, free of charge",
    id: (flat, lines) =>
      opensWith(lines, "permission is hereby") &&
      has(flat, "the above copyright notice and this permission notice")
        ? "MIT"
        : null,
    title: ["mit license", "permission is hereby granted"],
  },
  {
    body: "terms and conditions for use, reproduction, and distribution",
    id: (flat) =>
      /^(?:the )?apache license,? version 2\.0, january 2004/.test(flat) ||
      (flat.startsWith("terms and conditions for use") && has(flat, "grant of copyright license"))
        ? "Apache-2.0"
        : null,
    title: ["apache license", "terms and conditions"],
  },
  {
    body: "redistribution and use in source and binary forms",
    id(flat, lines) {
      const isBsd =
        opensWith(lines, "redistribution and use") &&
        has(flat, "redistributions in binary form must reproduce") &&
        !flat.includes("all advertising materials");
      if (!isBsd) return null;
      const hasThird = flat.includes("neither the name") || flat.includes("endorse or promote");
      return hasThird ? "BSD-3-Clause" : "BSD-2-Clause";
    },
    title: ["bsd", "redistribution and use"],
  },
  {
    body: "permission to use, copy, modify, and/or distribute this software",
    id: (flat, lines) =>
      opensWith(lines, "permission to use") &&
      has(flat, "provided that the above copyright notice and this permission notice appear")
        ? "ISC"
        : null,
    title: ["isc license", "permission to use, copy"],
  },
  {
    body: "covered software",
    id: (flat) => (/^mozilla public license,? version 2\.0/.test(flat) ? "MPL-2.0" : null),
    title: ["mozilla public license"],
  },
  {
    body: "this is free and unencumbered software",
    id: (flat) =>
      /^(?:the unlicense )?this is free and unencumbered software released into the public domain/.test(
        flat,
      ) && has(flat, "anyone is free to copy, modify, publish")
        ? "Unlicense"
        : null,
    title: ["free and unencumbered"],
  },
];

/** `null` si no se reconoce, o si el archivo lleva más de una. */
function detect(text: string): { id: string; title: string[] } | null {
  // Sin mayúsculas ni adornos de Markdown.
  const lines = linesOf(text).map((line) =>
    line.text
      .toLowerCase()
      .replace(/[#*=]+/g, " ")
      .replace(/\s+/g, " ")
      .trim(),
  );
  // Y sin saltos: el texto de una licencia se parte como sea.
  const flat = lines.filter(Boolean).join(" ");
  const gnu = GNU.exec(flat);
  if (gnu) {
    if (!flat.includes("free software foundation, inc") && !flat.includes(GNU_BODY)) return null;
    const version = gnu[2] ?? "";
    const prefix = GNU_PREFIX.get(gnu[1] ?? "") ?? "GPL";
    const id = `${prefix}-${version.includes(".") ? version : `${version}.0`}`;
    return { id, title: ["general public license"] };
  }
  const present = LICENSES.filter(({ body }) => flat.includes(body));
  const only = present.length === 1 ? present[0] : undefined;
  const id = only?.id(flat, lines);
  return only && id ? { id, title: only.title } : null;
}

/** La primera línea, de las de arriba, que nombra la licencia. */
function titleSpan(text: string, title: string[]): Span | null {
  for (const line of linesOf(text).slice(0, 40)) {
    const lower = line.text.toLowerCase();
    if (!title.some((part) => lower.includes(part))) continue;
    const start = line.offset + line.text.length - line.text.trimStart().length;
    return spansOf(text)(start, line.offset + line.text.trimEnd().length);
  }
  return null;
}

function read(text: string): Claims {
  const found = detect(text);
  if (!found) return {};
  return { license: [{ value: found.id, span: titleSpan(text, found.title) }] };
}

/** `LICENSE`, `LICENSE.md`, `LICENSE-MIT`… pero no un `license.py`. */
const FILE =
  /^license(?:[-_.](?:mit|apache(?:-?2(?:\.0)?)?|bsd|isc|gpl|lgpl|agpl|mpl|unlicense))?(?:\.(?:md|txt|rst))?$/;

export const licenseFile: ManifestReader = {
  names: ["LICENSE*"],
  matches: (name) => FILE.test(name),
  rootOnly: true,
  gives: ["license"],
  read: ({ text }) => read(text),
};
