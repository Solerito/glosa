export { languageAdapters, type SymbolAdapter } from "./adapters/registry";
export type * from "./adapters/types";

import { measureCoverage as measure } from "./analysis/coverage";
import { IDENTITY } from "./generators/identity";

export const measureCoverage = (model: Parameters<typeof measure>[0]) => measure(model, IDENTITY);
export {
  type AnalyzeProgress,
  type AnalyzeRequest,
  type AnalyzeResult,
  analyzeProject,
} from "./analyze";
export { buildDiagram } from "./generators/diagrams/build";
export { cyclesOf } from "./generators/diagrams/cycles";
export { fitLabel } from "./generators/diagrams/label";
export { layoutDiagram } from "./generators/diagrams/layout";
export { renderMermaid } from "./generators/diagrams/mermaid";
export {
  type DiagramScene,
  type DiagramSceneBox,
  type DiagramSceneEdge,
  type DiagramSceneGroup,
  type DiagramSceneHead,
  type DiagramSceneKey,
  type DiagramSceneRect,
  type DiagramSceneText,
  diagramScene,
} from "./generators/diagrams/scene";
export { renderSvg } from "./generators/diagrams/svg";
export {
  type DiagramRequest,
  type DiagramScope,
  MAX_DIAGRAM_NODES,
} from "./generators/diagrams/types";
export { type ExportResult, exportProject } from "./generators/export/export";
export { createSectionRenderer, type MarkdownSection } from "./generators/export/section";
export { shownDeclarations, symbolKeys } from "./generators/identity";
export { buildReadme, renderReadme } from "./generators/readme/build";
export { mergeReadme, renderMerge } from "./generators/readme/merge";
export type {
  ReadmeChoice,
  ReadmeDocument,
  ReadmeMergeEntry,
  ReadmeSection,
  ReadmeSectionId,
  ReadmeTemplate,
} from "./generators/readme/types";
export {
  buildReference,
  type Reference,
  type ReferenceCalls,
  type ReferenceEndpoint,
  type ReferenceLink,
  type ReferenceModule,
  type ReferenceSymbol,
} from "./generators/reference/build";
export { unreadSources } from "./generators/unread";
export type { SourceLanguage } from "./input/classify";
export { type InputFailure, type OpenedInput, openInput, type ReadResult } from "./input/open";
export { omittedFolderReason } from "./input/rules";
export { type LinkInput, type LinkResult, linkProject } from "./linking/link";
export { createSymbolIds, moduleId, symbolId } from "./model/ids";
export type * from "./model/input";
export type * from "./model/output";
export * from "./model/project";
export { readStoredProject, type StoredProjectResult } from "./model/stored-project";
export {
  type CancelSignal,
  type CodeParser,
  createCodeParser,
  type ParseRequest,
  type ParseResult,
  type SyntaxTree,
} from "./parsing/code-parser";
export type { GrammarHost, HighlightHost } from "./parsing/grammar-host";
export { GrammarLoadError } from "./parsing/grammar-loader";
export {
  createHighlighter,
  type Highlighter,
  HighlightQueryError,
  type HighlightResult,
  type HighlightToken,
} from "./parsing/highlighter";
export { RuntimeCrashedError, RuntimeLoadError } from "./parsing/runtime";
export type * from "./protocol";
export { redactSecrets } from "./security/redact";
export { redactDoc, redactSymbol } from "./security/symbols";
