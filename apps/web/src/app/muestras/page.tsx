import type { Metadata } from "next";
import type { ReactNode } from "react";
import { AnnotatedCode, type CodeNote } from "../../components/annotated-code";
import { Button } from "../../components/button";
import { EmptyState } from "../../components/empty-state";
import { Header, type Section } from "../../components/header";
import { type IndexContent, IndexNav } from "../../components/index-nav";
import { Notice } from "../../components/notice";
import { Progress } from "../../components/progress";
import { TextLink } from "../../components/text-link";
import { es } from "../../texts/es";
import { CrashButton } from "./crash-button";
import { longLine, longName, manyLines, nestedLines, shortLines, slugLines } from "./sample";

// Provisional: se borra en la tarea 1.10. Nadie la enlaza.
export const metadata: Metadata = {
  title: es.samples.metaTitle,
  robots: { index: false, follow: false },
};

const texts = es.samples;

const sections: Section[] = [
  { label: texts.sections.reference, href: "#codigo", current: true },
  { label: texts.sections.coverage, href: "#cobertura" },
  { label: texts.sections.readme, href: "#readme" },
  { label: texts.sections.diagrams, href: "#diagramas" },
];

const index: IndexContent = {
  title: "js-basic",
  items: [
    { label: "Badge.jsx", href: "#badge" },
    { label: "single.cjs", href: "#single" },
    { label: "slug.js", href: "#contenido", current: true },
    { label: "slugify", href: "#codigo-slugify", depth: 1 },
    { label: "SlugRegistry", href: "#codigo-registry", depth: 1 },
    { label: "unique", href: "#codigo-unique", depth: 2 },
    { label: "store.cjs", href: "#store" },
  ],
};

const note = (id: string, startLine: number, endLine: number, text: string): CodeNote => ({
  id,
  startLine,
  endLine,
  body: <p>{text}</p>,
});

const swatches = [
  ["paper", "bg-paper"],
  ["leaf", "bg-leaf"],
  ["ink", "bg-ink"],
  ["faded", "bg-faded"],
  ["verdigris", "bg-verdigris"],
  ["minium", "bg-minium"],
  ["tint", "bg-tint"],
] as const;

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-4">
      <h2 className="font-semibold text-[1.375rem] leading-7">{title}</h2>
      {children}
    </section>
  );
}

/** A sangre en pantallas estrechas, para dar más ancho al código. */
function Bleed({ children }: { children: ReactNode }) {
  return <div className="max-[899px]:-mx-4">{children}</div>;
}

export default function SamplesPage() {
  const exportButton = <Button variant="primary">{texts.export}</Button>;
  return (
    <>
      <Header homeHref="/" sections={sections} index={index} action={exportButton} />
      <div className="px-4 pb-16 min-[900px]:grid min-[900px]:grid-cols-[13rem_minmax(0,1fr)] min-[900px]:gap-x-8 min-[900px]:px-8">
        <div className="hidden pt-1.5 min-[900px]:block">
          <IndexNav {...index} />
        </div>
        <main id="contenido" className="min-w-0 space-y-12 pt-4">
          <div id="codigo" className="space-y-6">
            <div className="space-y-2">
              <h1 className="font-medium text-[2rem] leading-10 min-[900px]:text-[2.5rem] min-[900px]:leading-[3rem]">
                <span translate="no">slug.js</span>
              </h1>
              <p className="max-w-[42rem] text-faded">
                {texts.intro} <TextLink href="#cobertura">{texts.introLink}</TextLink>
              </p>
            </div>
            <Bleed>
              <AnnotatedCode
                label={texts.labels.slug}
                firstLine={1}
                lines={slugLines}
                notes={[
                  note("diacritics", 10, 11, texts.notes.diacritics),
                  note("dashes", 13, 14, texts.notes.dashes),
                  note("unique", 22, 26, texts.notes.unique),
                ]}
              />
            </Bleed>
            <p className="text-faded text-sm">{texts.handWritten}</p>
          </div>

          <Block title={texts.titles.color}>
            <ul className="grid max-w-xl grid-cols-2 gap-4">
              {swatches.map(([name, background]) => (
                <li key={name} className="flex items-center gap-3">
                  <span className={`size-11 flex-none rounded border border-faded ${background}`} />
                  <span className="min-w-0 break-words">
                    <code className="block font-mono text-sm" translate="no">
                      {name}
                    </code>
                    <span className="block text-faded text-sm">{texts.colors[name]}</span>
                  </span>
                </li>
              ))}
            </ul>
          </Block>

          <Block title={texts.titles.type}>
            <p className="font-medium text-[2rem] leading-10">{texts.type.display}</p>
            <p>{texts.type.body}</p>
            <p className="text-faded text-sm">{texts.type.small}</p>
            <p className="font-mono text-sm" translate="no">
              0O 1lI {"{}"} =&gt; <strong>SlugRegistry</strong>
            </p>
          </Block>

          <Block title={texts.titles.actions}>
            <div className="flex flex-wrap items-center gap-4">
              <Button variant="primary">{texts.export}</Button>
              <Button>{es.samples.cancel}</Button>
              <Button variant="primary" disabled>
                {texts.disabled}
              </Button>
              <Button disabled>{texts.disabled}</Button>
              <TextLink href="#codigo" standalone>
                {texts.link}
              </TextLink>
            </div>
          </Block>

          <Block title={texts.titles.states}>
            <Notice kind="error">{texts.syntaxError}</Notice>
            <Notice kind="warning">{es.samples.truncated}</Notice>
            <EmptyState>{texts.emptyCallers}</EmptyState>
            <EmptyState action={<Button>{texts.emptyAction}</Button>}>{texts.empty}</EmptyState>
            <Progress label={es.samples.progressLabel} value={3} max={4}>
              {texts.progress.start}
              <span translate="no">{texts.progress.file}</span>
              {texts.progress.end}
            </Progress>
            <Progress label={texts.download.label}>{texts.download.text}</Progress>
            <CrashButton />
          </Block>

          <Block title={texts.titles.consecutive}>
            <Bleed>
              <AnnotatedCode
                label={texts.labels.consecutive}
                firstLine={21}
                lines={shortLines}
                notes={[
                  note("first", 21, 21, texts.cases.single),
                  note("second", 22, 22, texts.cases.next),
                  note("third", 23, 23, texts.cases.next),
                  note("twin-a", 24, 25, texts.cases.twin),
                  note("twin-b", 24, 25, texts.cases.twin),
                ]}
              />
            </Bleed>
          </Block>

          <Block title={texts.titles.nested}>
            <Bleed>
              <AnnotatedCode
                label={texts.labels.nested}
                firstLine={1}
                lines={nestedLines}
                notes={[
                  note("whole", 1, 36, texts.nested.whole),
                  note("filter", 4, 8, texts.nested.filter),
                  note("group", 10, 15, texts.nested.group),
                  note("result", 27, 35, texts.nested.result),
                ]}
              />
            </Bleed>
          </Block>

          <Block title={texts.titles.longNote}>
            <Bleed>
              <AnnotatedCode
                label={texts.labels.longNote}
                firstLine={21}
                lines={shortLines.slice(0, 3)}
                notes={[
                  {
                    id: "essay",
                    startLine: 22,
                    endLine: 23,
                    body: texts.cases.essay.map((paragraph) => <p key={paragraph}>{paragraph}</p>),
                  },
                ]}
              />
            </Bleed>
          </Block>

          <Block title={texts.titles.invalid}>
            <Bleed>
              <AnnotatedCode
                label={texts.labels.invalid}
                firstLine={21}
                lines={shortLines}
                notes={[
                  note("reversed", 25, 22, texts.cases.reversed),
                  note("outside", 90, 95, texts.cases.outside),
                  note("partly", 25, 40, texts.cases.partly),
                ]}
              />
            </Bleed>
          </Block>

          <Block title={texts.titles.plain}>
            <Bleed>
              <AnnotatedCode
                label={texts.labels.plain}
                firstLine={21}
                lines={shortLines}
                notes={[]}
              />
            </Bleed>
          </Block>

          <Block title={texts.titles.longLine}>
            <h3 className="break-all font-mono text-sm" translate="no">
              {longName}
            </h3>
            <Bleed>
              <AnnotatedCode
                label={texts.labels.longLine}
                firstLine={1}
                lines={longLine}
                notes={[note("wide", 2, 2, texts.cases.wide)]}
              />
            </Bleed>
          </Block>

          <Block title={texts.titles.longRange}>
            <Bleed>
              <AnnotatedCode
                label={texts.labels.longRange}
                firstLine={1}
                lines={manyLines}
                notes={[note("all", 1, 300, texts.cases.all)]}
              />
            </Bleed>
          </Block>
        </main>
      </div>
    </>
  );
}
