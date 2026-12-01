import { ChevronRight, TriangleAlert } from "lucide-react";
import { Button } from "../../../primitives/button.tsx";
import { pluralize } from "@shigomori/contracts/words";
import { cn } from "../../../lib/utils.ts";
import type { GitOperationState } from "@shigomori/contracts/schemas";

const STOPPED: Record<string, string> = {
  merge: "Merge",
  rebase: "Rebase",
  "cherry-pick": "Cherry-pick",
  revert: "Revert",
  squash: "Squash",
  "git am": "git am",
  bisect: "Bisect",
  "cherry-pick or revert": "Cherry-pick",
};

export function OperationBannerView({
  state,
  onGitPage = false,
  canCommand,
  busy,
  onAbort,
  onContinue,
  onResolve,
}: {
  state: GitOperationState | undefined;
  onGitPage?: boolean;
  canCommand: boolean;
  busy: boolean;
  onAbort: () => void;
  onContinue: () => void;
  onResolve: () => void;
}) {
  if (!state || (state.operation === null && state.conflicted === 0)) {
    return null;
  }
  const title =
    state.operation === null
      ? "Conflicts in the working tree"
      : `${STOPPED[state.operation] ?? state.operation} stopped`;
  const detail =
    state.conflicted > 0
      ? `${pluralize(state.conflicted, "file")} to resolve`
      : "every conflict resolved";
  return (
    <div
      className={cn(
        "flex flex-wrap items-center rounded-lg bg-amber-500/10",
        onGitPage
          ? "gap-x-2 gap-y-1 px-2 py-1.5 text-xs"
          : "gap-x-3 gap-y-1.5 px-3 py-2 text-sm",
      )}
    >
      <TriangleAlert
        aria-hidden
        className={cn(
          "shrink-0 text-amber-500",
          onGitPage ? "size-3.5" : "size-4",
        )}
      />
      <div
        className={cn("min-w-0 flex-1", onGitPage ? "basis-32" : "basis-40")}
      >
        {onGitPage ? (
          <>
            <div>{title}</div>
            <div className="text-muted-foreground">{detail}</div>
          </>
        ) : (
          <>
            {title}
            <span className="ml-2 text-muted-foreground">{detail}</span>
          </>
        )}
      </div>
      {canCommand && (
        <div
          className={cn(
            "flex shrink-0 items-center gap-1",
            onGitPage && "ml-auto",
          )}
        >
          {state.operation !== null && (
            <Button variant="ghost" size="xs" disabled={busy} onClick={onAbort}>
              Abort
            </Button>
          )}
          {state.conflicted === 0
            ? state.continuable && (
                <Button
                  variant="outline"
                  size="xs"
                  disabled={busy}
                  onClick={onContinue}
                >
                  Continue
                </Button>
              )
            : !onGitPage && (
                <Button variant="outline" size="xs" onClick={onResolve}>
                  Resolve
                  <ChevronRight />
                </Button>
              )}
        </div>
      )}
    </div>
  );
}
