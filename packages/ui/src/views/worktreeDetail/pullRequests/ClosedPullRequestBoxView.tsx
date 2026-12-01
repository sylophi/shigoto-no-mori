import { ErrorBanner } from "../../../primitives/error-banner.tsx";
import { Button } from "../../../primitives/button.tsx";
import { Check } from "lucide-react";
import { DropdownMenuItem } from "../../../primitives/dropdown-menu.tsx";
import { cn } from "../../../lib/utils.ts";
import { ConfirmDestructiveButton } from "../../../primitives/confirm-destructive-button.tsx";
import {
  SPLIT_BUTTON_MAIN,
  SplitButton,
} from "../../../primitives/split-button.tsx";

export interface StackCleanupFailure {
  label: string;
  message: string;
  // cleanup: a script kept a worktree (a retry or --skip-cleanup answers it).
  // refused: the device won't run commands from here. error: mostly a dirty
  // worktree (force).
  kind: "cleanup" | "refused" | "error";
}

export const STACK_ERROR_TITLE = "Couldn't delete the stack's worktrees";

export type DeleteReach = "one" | "stack";

export interface StackError {
  message: string;
  kind: StackCleanupFailure["kind"];
}

export interface StackRunOptions {
  force?: boolean;
  skipCleanup?: boolean;
}

export function ClosedPullRequestBoxView({
  count,
  reach,
  armed,
  deletePending,
  stackPending,
  deleteBlockedReason,
  blockedNote,
  stackError,
  deleteError,
  onDelete,
  onDeleteStack,
  onRunStack,
  onPickReach,
  onDismissStackError,
}: {
  // 0 or 1 when there is no stack to take along.
  count: number;
  reach: DeleteReach;
  armed: boolean;
  deletePending: boolean;
  stackPending: boolean;
  deleteBlockedReason?: string;
  blockedNote: string | null;
  stackError: StackError | null;
  deleteError: string | null;
  // Asked twice, through the confirm.
  onDelete: () => void;
  onDeleteStack: () => void;
  // Run at once, offered after a failure.
  onRunStack: (opts?: StackRunOptions) => void;
  onPickReach: (reach: DeleteReach) => void;
  onDismissStackError: () => void;
}) {
  const pending = stackPending || deletePending;
  const deleteOne = {
    pending: deletePending,
    disabled: stackPending,
    pendingLabel: "Deleting…",
    idleLabel: "Delete worktree",
    onClick: onDelete,
    disabledReason: deleteBlockedReason,
  };
  const deleteButton = (
    <ConfirmDestructiveButton
      armed={armed}
      armedLabel="Confirm delete?"
      {...(reach === "stack"
        ? {
            pending: stackPending,
            disabled: deletePending,
            pendingLabel: "Deleting stack…",
            idleLabel: `Delete ${count} stack worktrees`,
            onClick: onDeleteStack,
          }
        : deleteOne)}
      className={cn(count > 1 && SPLIT_BUTTON_MAIN)}
    />
  );
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-end gap-2">
        {count > 1 && stackError && stackError.kind !== "refused" ? (
          <>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={onDismissStackError}
            >
              Cancel
            </Button>
            <ConfirmDestructiveButton
              armed={armed}
              armedLabel="Confirm delete?"
              {...deleteOne}
            />
            {stackError.kind === "cleanup" ? (
              <>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={pending}
                  onClick={() => onRunStack()}
                >
                  Retry
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="destructive"
                  disabled={pending}
                  onClick={() => onRunStack({ skipCleanup: true })}
                >
                  Skip cleanup scripts
                </Button>
              </>
            ) : (
              <Button
                type="button"
                size="sm"
                variant="destructive"
                disabled={pending}
                onClick={() => onRunStack({ force: true })}
              >
                Delete {count} stack worktrees anyway
              </Button>
            )}
          </>
        ) : count > 1 ? (
          // This worktree by default: taking more than the page you are on
          // is the surprise to avoid.
          <SplitButton
            main={deleteButton}
            variant="outline-destructive"
            disabled={pending}
            menuLabel="Choose what to delete"
          >
            {(
              [
                ["one", "This worktree"],
                ["stack", `All ${count} stack worktrees`],
              ] as const
            ).map(([value, label]) => (
              <DropdownMenuItem key={value} onClick={() => onPickReach(value)}>
                <span className="flex-1">{label}</span>
                {reach === value && (
                  <Check
                    aria-hidden
                    className="size-3.5 text-muted-foreground"
                  />
                )}
              </DropdownMenuItem>
            ))}
          </SplitButton>
        ) : (
          deleteButton
        )}
      </div>
      {blockedNote && (
        <p className="text-right text-xs text-muted-foreground">
          {blockedNote}
        </p>
      )}
      {stackError && (
        <ErrorBanner message={stackError.message} title={STACK_ERROR_TITLE} />
      )}
      {deleteError && (
        <ErrorBanner
          message={deleteError}
          title="Couldn't delete the worktree"
        />
      )}
    </div>
  );
}
