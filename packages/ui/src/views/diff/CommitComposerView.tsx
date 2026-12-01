import { useRef, useState } from "react";
import {
  Combine,
  GitCommitHorizontal,
  Loader2,
  PencilLine,
  X,
} from "lucide-react";
import { Button } from "../../primitives/button.tsx";
import { ErrorBanner } from "../../primitives/error-banner.tsx";
import { Input } from "../../primitives/input.tsx";
import type { Binding } from "../../lib/keymap.ts";
import { Textarea } from "../../primitives/textarea.tsx";
import { SimpleTooltip } from "../../primitives/tooltip.tsx";
import { pluralize } from "@shigomori/contracts/words";
import { cn } from "../../lib/utils.ts";
import type { ChangedFile } from "@shigomori/contracts/schemas";

export interface CommitDraft {
  summary: string;
  description: string;
}

const SUMMARY_SOFT_LIMIT = 72;

export function CommitComposerView({
  files,
  included,
  draft,
  onDraftChange,
  pending,
  error,
  amend,
  addToLast,
  onCommit,
  commitKeys,
}: {
  files: readonly ChangedFile[];
  included: number;
  draft: CommitDraft;
  onDraftChange: (next: CommitDraft) => void;
  pending: boolean;
  error: Error | null;
  amend: { hash: string; onCancel: () => void } | null;
  addToLast: { subject: string; onAdd: () => void } | null;
  onCommit: () => void;
  commitKeys: Binding;
}) {
  const descriptionRef = useRef<HTMLTextAreaElement>(null);
  const [writing, setWriting] = useState(false);
  const conflicted = files.filter((file) => file.conflicted).length;
  const summary = draft.summary.trim();
  const label = buttonLabel({
    pending,
    amending: amend !== null,
    total: files.length,
    included,
  });
  const ready =
    !pending && conflicted === 0 && (included > 0 || amend !== null);
  const canCommit = ready && summary.length > 0;
  const blocked = ready && !canCommit ? "Write a summary first" : undefined;

  const submit = () => {
    if (canCommit) onCommit();
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    if (commitKeys.matches(e)) {
      e.preventDefault();
      submit();
    } else if (e.key === "Enter" && e.target instanceof HTMLInputElement) {
      e.preventDefault();
      descriptionRef.current?.focus();
    }
  };

  const onSummaryPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData("text/plain");
    if (!text.includes("\n")) return;
    const input = e.currentTarget;
    const before = draft.summary.slice(0, input.selectionStart ?? 0);
    const after = draft.summary.slice(
      input.selectionEnd ?? draft.summary.length,
    );
    // Strip a leading blank line (common in terminal copies) so it doesn't
    // yield an empty summary.
    const [first = "", ...rest] = text
      .replace(/\r\n?/g, "\n")
      .replace(/^\s*\n/, "")
      .split("\n");
    const body = rest.join("\n").replace(/^\n+/, "").trimEnd();
    e.preventDefault();
    onDraftChange({
      summary: `${before}${first}${after}`,
      description: [body, draft.description.trim() && draft.description]
        .filter(Boolean)
        .join("\n\n"),
    });
  };

  const left = SUMMARY_SOFT_LIMIT - [...summary].length;
  const showCount = left < 10;
  const overLimit = left < 0;

  return (
    <div
      data-slot="commit-composer"
      className="flex flex-col gap-1.5 px-3 pt-1.5"
      // Collapse only when focus leaves the composer so clicking Commit doesn't
      // shift the button mid-click.
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setWriting(false);
      }}
    >
      {amend && (
        <div className="flex items-center gap-1.5 rounded-md bg-amber-500/10 py-1 pr-1 pl-2 text-xs">
          <PencilLine
            aria-hidden
            className="size-3.5 shrink-0 text-amber-500"
          />
          <span className="min-w-0 flex-1 truncate">
            Amending{" "}
            <span className="font-mono text-muted-foreground">
              {amend.hash}
            </span>
          </span>
          <Button
            variant="ghost"
            size="icon-xs"
            onClick={amend.onCancel}
            disabled={pending}
            aria-label="Stop amending"
          >
            <X />
          </Button>
        </div>
      )}
      <div className="relative">
        <Input
          value={draft.summary}
          onChange={(e) => onDraftChange({ ...draft, summary: e.target.value })}
          onKeyDown={onKeyDown}
          onPaste={onSummaryPaste}
          placeholder="Summary (required)"
          aria-label="Commit summary"
          spellCheck
          disabled={pending}
          className={cn("w-full px-2.5 py-1.5 text-xs", showCount && "pr-9")}
        />
        {showCount && (
          <SimpleTooltip
            tip={
              overLimit
                ? `Past ${SUMMARY_SOFT_LIMIT} characters, most git tools cut the summary off`
                : `${left} left before most git tools cut the summary off`
            }
          >
            <span
              className={cn(
                "tabular absolute top-1/2 right-2.5 -translate-y-1/2 text-2xs",
                overLimit ? "text-amber-500" : "text-muted-foreground",
              )}
            >
              {left}
            </span>
          </SimpleTooltip>
        )}
      </div>
      <Textarea
        ref={descriptionRef}
        value={draft.description}
        onChange={(e) =>
          onDraftChange({ ...draft, description: e.target.value })
        }
        onKeyDown={onKeyDown}
        onFocus={() => setWriting(true)}
        placeholder="Description"
        aria-label="Commit description"
        rows={1}
        disabled={pending}
        className={cn(
          "[field-sizing:content] max-h-48 w-full resize-none px-2.5 py-1.5 text-xs transition-[min-height]",
          writing ? "min-h-20" : "min-h-0",
        )}
      />
      {conflicted > 0 && (
        <p className="text-xs text-amber-500">
          Resolve the {pluralize(conflicted, "conflicted file")} before
          committing.
        </p>
      )}
      {error && (
        <ErrorBanner>
          <pre className="max-h-32 overflow-auto font-mono text-2xs whitespace-pre-wrap select-text">
            {error.message}
          </pre>
        </ErrorBanner>
      )}
      <div className="flex gap-1.5">
        {addToLast && (
          <SimpleTooltip tip={`Add to “${addToLast.subject}”`}>
            <Button
              type="button"
              size="icon-sm"
              disabled={pending || conflicted > 0 || included === 0}
              onClick={addToLast.onAdd}
              aria-label="Add to the last commit"
            >
              <Combine aria-hidden />
            </Button>
          </SimpleTooltip>
        )}
        <SimpleTooltip tip={blocked}>
          <Button
            type="button"
            size="sm"
            disabled={!canCommit}
            onClick={submit}
            keys={canCommit ? commitKeys.label : undefined}
            aria-keyshortcuts={commitKeys.aria}
            className="min-w-0 flex-1"
          >
            {pending ? (
              <Loader2 aria-hidden className="animate-spin" />
            ) : (
              <GitCommitHorizontal aria-hidden />
            )}
            <span className="min-w-0 flex-1 truncate text-left">{label}</span>
          </Button>
        </SimpleTooltip>
      </div>
    </div>
  );
}

function buttonLabel({
  pending,
  amending,
  total,
  included,
}: {
  pending: boolean;
  amending: boolean;
  total: number;
  included: number;
}): string {
  if (pending) return amending ? "Amending…" : "Committing…";
  const what = pluralize(included, "file");
  const scope = included === total && total > 1 ? `all ${what}` : what;
  if (amending) {
    return included === 0 ? "Amend the message" : `Amend with ${scope}`;
  }
  if (total === 0) return "Nothing to commit";
  if (included === 0) return "Nothing ticked";
  return `Commit ${scope}`;
}
