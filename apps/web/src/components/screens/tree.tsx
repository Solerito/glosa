"use client";

import { useState } from "react";
import {
  type FileNode,
  type FolderCounts,
  type FolderNode,
  isIncluded,
  isLocked,
  type TreeNode,
} from "../../project/tree";
import { reviewTexts, skipReasonTexts } from "../../texts/es-project";
import { Button } from "../button";
import { formatNumber, formatSize } from "./format";
import { useReveal } from "./use-reveal";

/** Hijos que enseña una carpeta antes de «Ver más». */
const PAGE = 200;
/** Carpetas de primer nivel que empiezan abiertas. */
const OPEN_AT_START = 3;
/** A partir de aquí no se sangra más: a 360 px no quedaría sitio para el nombre. */
const MAX_INDENT = 6;

interface TreeProps {
  overrides: ReadonlyMap<string, boolean>;
  counts: Map<string, FolderCounts>;
  onToggle: (node: TreeNode, include: boolean) => void;
}

function Check({
  label,
  checked,
  mixed = false,
  onChange,
}: {
  label: string;
  checked: boolean;
  mixed?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex size-11 flex-none cursor-pointer items-center justify-center">
      <input
        type="checkbox"
        aria-label={label}
        className="size-5 cursor-pointer accent-verdigris"
        checked={checked}
        ref={(input) => {
          if (input) input.indeterminate = mixed;
        }}
        onChange={(event) => onChange(event.target.checked)}
      />
    </label>
  );
}

const Gap = () => <span className="size-11 flex-none" />;

function File({ node, overrides, onToggle }: TreeProps & { node: FileNode }) {
  const { file } = node;
  const locked = isLocked(file);
  const included = isIncluded(file, overrides);
  let reason: string | null = null;
  if (!included) {
    const proposed = file.decision.kind === "skip" ? file.decision.reason : "user-excluded";
    reason = skipReasonTexts[overrides.has(file.path) ? "user-excluded" : proposed];
    if (locked) reason = `${reason}, ${reviewTexts.locked}`;
  }
  return (
    <li className="flex items-start">
      <Gap />
      {locked ? (
        <Gap />
      ) : (
        <Check
          label={reviewTexts.toggle(file.path)}
          checked={included}
          onChange={(checked) => onToggle(node, checked)}
        />
      )}
      <div className="flex min-h-11 min-w-0 flex-1 flex-wrap items-center gap-x-3 py-1">
        <span
          className={`break-all font-mono text-sm ${included ? "" : "text-faded"}`}
          translate="no"
        >
          {node.name}
        </span>
        <span className="min-w-0 text-faded text-sm [overflow-wrap:anywhere]">
          {reason ?? formatSize(file.size)}
        </span>
      </div>
    </li>
  );
}

function Folder({
  node,
  depth,
  startsOpen,
  ...props
}: TreeProps & { node: FolderNode; depth: number; startsOpen: boolean }) {
  const [open, setOpen] = useState(startsOpen);
  const counts = props.counts.get(node.path) ?? { files: 0, included: 0, toggleable: 0 };
  const omitted = node.omitted !== null;
  return (
    <li>
      <div className="flex items-start">
        {omitted ? (
          <>
            <Gap />
            <Gap />
          </>
        ) : (
          <>
            <button
              type="button"
              className="flex size-11 flex-none items-center justify-center rounded hover:bg-tint"
              aria-expanded={open}
              aria-label={reviewTexts.expand(node.path)}
              onClick={() => setOpen(!open)}
            >
              <svg className="size-4" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path
                  d={open ? "M3 6L8 11L13 6" : "M6 3L11 8L6 13"}
                  stroke="currentColor"
                  strokeWidth="1.75"
                />
              </svg>
            </button>
            {counts.toggleable > 0 ? (
              <Check
                label={reviewTexts.toggle(node.path)}
                checked={counts.included === counts.toggleable}
                mixed={counts.included > 0 && counts.included < counts.toggleable}
                onChange={(checked) => props.onToggle(node, checked)}
              />
            ) : (
              <Gap />
            )}
          </>
        )}
        <div className="flex min-h-11 min-w-0 flex-1 flex-wrap items-center gap-x-3 py-1">
          <span className="break-all font-bold font-mono text-sm" translate="no">
            {node.name}/
          </span>
          <span className="min-w-0 text-faded text-sm tabular-nums [overflow-wrap:anywhere]">
            {node.omitted !== null
              ? reviewTexts.notWalked(skipReasonTexts[node.omitted])
              : reviewTexts.folderCount(formatNumber(counts.included), formatNumber(counts.files))}
          </span>
        </div>
      </div>
      {open && !omitted && <Rows folder={node} depth={depth + 1} {...props} />}
    </li>
  );
}

export function Rows({
  folder,
  depth,
  ...props
}: TreeProps & { folder: FolderNode; depth: number }) {
  const { list, shown, left, more } = useReveal<HTMLUListElement>(folder.children.length, PAGE);
  const firstFolders = depth === 0 ? folder.children.slice(0, OPEN_AT_START) : [];
  return (
    <ul ref={list} className={depth > 0 && depth <= MAX_INDENT ? "pl-5" : undefined}>
      {folder.children
        .slice(0, shown)
        .map((child) =>
          child.kind === "folder" ? (
            <Folder
              key={`${child.path}/`}
              node={child}
              depth={depth}
              startsOpen={firstFolders.includes(child)}
              {...props}
            />
          ) : (
            <File key={child.path} node={child} {...props} />
          ),
        )}
      {left > 0 && (
        <li className="py-2 pl-11">
          <Button onClick={more}>{reviewTexts.more(formatNumber(left))}</Button>
        </li>
      )}
    </ul>
  );
}
