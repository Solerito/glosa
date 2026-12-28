// El título con la descripción, la licencia y las dos secciones que solo se escriben a mano.
import type { Fact, ProjectModel, SourceRef } from "../../model/project";
import { codeSpan, encodePath, flat, inline, paragraph } from "../markdown";
import { isCutByTime, unreadSources } from "../unread";
import { and, Draft, lookedIn } from "./draft";
import { lookedInOf, pathsOf } from "./folders";
import { searched } from "./searched";
import { README_TEXTS as TEXTS } from "./texts";

/** Los valores de un dato suelto, cada uno con su archivo (R6). */
function options(
  draft: Draft,
  fact: Extract<Fact<string>, { status: "conflict" }>,
  label: string,
  write: (value: string) => string,
  from: (path: string) => string = codeSpan,
): void {
  const lines = draft.cap(fact.options).map(({ value, source }) => {
    draft.datum(value, [source], true);
    return `- ${write(value)} (${TEXTS.accordingTo} ${from(source.path)})`;
  });
  draft.add(`**${label}**`, lines.join("\n"));
}

/** Un `#` al final cerraría el título. */
function headingText(name: string): string {
  const text = inline(flat(name));
  return text.endsWith("#") ? `${text.slice(0, -1)}\\#` : text;
}

/** Que no está todo se dice aquí, que sale en las tres plantillas. */
function askIncomplete(draft: Draft, model: ProjectModel): void {
  const { count } = unreadSources(model);
  const missing = [
    ...(isCutByTime(model) ? [TEXTS.cutByTime] : []),
    ...(count > 0 ? [TEXTS.unreadHere(count)] : []),
  ];
  if (missing.length > 0) draft.ask(missing.join(" "));
}

export function intro(model: ProjectModel): {
  draft: Draft;
  title: string;
  heading: string;
} {
  const draft = new Draft();
  const { name: openedAs, facts } = model;
  const { name, description } = facts;
  askIncomplete(draft, model);
  let title = openedAs;

  if (name.status === "found" && flat(name.value) !== "") {
    title = name.value;
    draft.datum(name.value, name.sources);
  } else if (name.status === "conflict") {
    options(draft, name, TEXTS.names, codeSpan);
    draft.ask(TEXTS.manyNames, ...lookedIn(name.options.map(({ source }) => source.path)));
  } else {
    draft.ask(TEXTS.noName, ...searched(model, lookedInOf(name)));
  }

  if (description.status === "found" && flat(description.value) !== "") {
    draft.datum(description.value, description.sources);
    draft.add(paragraph(description.value));
  } else if (description.status === "conflict") {
    options(draft, description, TEXTS.descriptions, paragraph);
    draft.ask(
      TEXTS.manyDescriptions,
      ...lookedIn(description.options.map(({ source }) => source.path)),
    );
  } else {
    draft.ask(TEXTS.noDescription, ...searched(model, lookedInOf(description)));
  }

  return { draft, title, heading: `# ${headingText(title)}` };
}

const isLicenseFile = (path: string) => /^licen[cs]e/i.test(path.slice(path.lastIndexOf("/") + 1));

const linkTo = (path: string) =>
  isLicenseFile(path) ? `[${codeSpan(path)}](${encodePath(path)})` : codeSpan(path);

/** El archivo con el texto es uno más de los datos. */
function textFiles(draft: Draft, sources: readonly SourceRef[]): string[] {
  const files = pathsOf(sources).filter(isLicenseFile).slice(0, 5);
  for (const file of files) {
    draft.datum(
      file,
      sources.filter(({ path }) => path === file),
    );
  }
  return files;
}

export function license(model: ProjectModel): Draft {
  const draft = new Draft();
  const fact = model.facts.license;
  if (fact.status === "missing") {
    draft.ask(TEXTS.noLicense, ...searched(model, fact.lookedIn));
  } else if (fact.status === "conflict") {
    options(draft, fact, TEXTS.licenses, codeSpan, linkTo);
    draft.ask(TEXTS.manyLicenses, ...lookedIn(fact.options.map(({ source }) => source.path)));
  } else {
    draft.datum(fact.value, fact.sources);
    const files = textFiles(draft, fact.sources);
    const links = files.map(linkTo);
    const last = links.pop();
    const before = links.length > 0 ? `${links.join(", ")} ${and(files.at(-1) ?? "")} ` : "";
    const fullText = last === undefined ? "" : ` ${TEXTS.fullText} ${before}${last}.`;
    draft.add(`${TEXTS.license} ${codeSpan(fact.value)}.${fullText}`);
  }
  return draft;
}

export function byHand(pending: string): Draft {
  const draft = new Draft();
  draft.ask(pending);
  return draft;
}
