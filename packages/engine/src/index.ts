export { languageAdapters, type SymbolAdapter } from "./adapters/registry";
export type * from "./adapters/types";
export { measureCoverage } from "./analysis/coverage";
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
export { RuntimeCrashedError, RuntimeLoadError } from "./parsing/runtime";
export type * from "./protocol";
export { redactSecrets } from "./security/redact";
export { redactDoc, redactSymbol } from "./security/symbols";
