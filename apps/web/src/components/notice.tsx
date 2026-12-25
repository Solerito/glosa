import type { ReactNode } from "react";
import { shellTexts } from "../texts/es-shell";

/** Error o aviso: icono y palabra, además del color. */
export function Notice({ kind, children }: { kind: "error" | "warning"; children: ReactNode }) {
  return (
    <div className="flex gap-2.5">
      <svg
        className="mt-0.5 size-5 flex-none text-minium"
        viewBox="0 0 20 20"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M10 3L18 17H2ZM10 8V12M10 14.5V14.6" />
      </svg>
      <p className="min-w-0 break-words">
        <strong className="text-minium">{shellTexts.notice[kind]}.</strong> {children}
      </p>
    </div>
  );
}
