import { Trash2 } from "lucide-react";
import { type ReactNode, useRef } from "react";
import { Button } from "../../primitives/button.tsx";
import { InlineError } from "../../primitives/inline-error.tsx";
import { SimpleTooltip } from "../../primitives/tooltip.tsx";
import { assertNever } from "../../lib/utils.ts";
import { cleanupFailedNote } from "../../lib/scriptRun.ts";
import { type CleanupError, type Worktree } from "@shigomori/contracts/schemas";
import {
  CollapsedThroughProvider,
  FooterVerbView,
  LABEL_RANK,
} from "./FooterVerbView.tsx";
import { useFittedLabels } from "./footerFit.ts";

export type WorktreeFooterState =
  | { kind: "cleanupError"; error: CleanupError }
  | { kind: "needsForce"; errorMessage: string; busy: boolean }
  | { kind: "cleanupRunning"; cancelling: boolean }
  | {
      kind: "normal";
      confirmDelete: boolean;
      busy: boolean;
      deleteBlockedReason: string | undefined;
    };

export interface WorktreeFooterActions {
  onCancelCleanupError: () => void;
  onOpenCleanupConsole: () => void;
  onRetryCleanup: () => void;
  onSkipCleanup: () => void;
  onCancelForce: () => void;
  onForceDelete: () => void;
  onCancelCleanup: () => void;
  onDelete: () => void;
}

export interface WorktreeDetailFooterProps {
  worktree: Worktree;
  state: WorktreeFooterState;
  actions: WorktreeFooterActions;
  leading?: ReactNode;
  options?: ReactNode;
  // Set while a remote host hasn't granted this client command access.
  readOnlyNote?: string;
}

export function WorktreeDetailFooterView({
  worktree,
  state,
  actions,
  leading,
  readOnlyNote,
  agents,
  optionsMenu,
}: Omit<WorktreeDetailFooterProps, "options"> & {
  agents?: ReactNode;
  optionsMenu: ReactNode;
}) {
  const footerRef = useRef<HTMLElement>(null);
  const leadingRef = useRef<HTMLDivElement>(null);
  const collapsedThrough = useFittedLabels(footerRef, leadingRef);
  return (
    <CollapsedThroughProvider value={collapsedThrough}>
      <footer
        ref={footerRef}
        className="flex h-9.5 items-center gap-3 border-t border-border bg-card px-6 phone:h-11 phone:px-4"
      >
        {state.kind === "normal" && leading && (
          <div ref={leadingRef} className="flex min-w-0 items-center gap-1">
            {leading}
          </div>
        )}
        {readOnlyNote === undefined ? (
          renderFooterContent(worktree, state, actions, agents, optionsMenu)
        ) : (
          <SimpleTooltip whenTruncated tip={readOnlyNote}>
            <span className="ml-auto min-w-0 truncate text-xs text-muted-foreground">
              {readOnlyNote}
            </span>
          </SimpleTooltip>
        )}
      </footer>
    </CollapsedThroughProvider>
  );
}

function renderFooterContent(
  worktree: Worktree,
  state: WorktreeFooterState,
  actions: WorktreeFooterActions,
  agents: ReactNode,
  optionsMenu: ReactNode,
): ReactNode {
  switch (state.kind) {
    case "cleanupError":
      return <CleanupErrorRow {...state} actions={actions} />;
    case "needsForce":
      return <NeedsForceRow {...state} actions={actions} />;
    case "cleanupRunning":
      return (
        <CleanupRunningRow
          {...state}
          onCancelCleanup={actions.onCancelCleanup}
        />
      );
    case "normal":
      return (
        <NormalRow
          worktree={worktree}
          {...state}
          agents={agents}
          optionsMenu={optionsMenu}
          onDelete={actions.onDelete}
        />
      );
    default:
      return assertNever(state);
  }
}

function CleanupErrorRow({
  error,
  actions,
}: {
  error: CleanupError;
  actions: WorktreeFooterActions;
}) {
  return (
    <>
      <span className="min-w-0 flex-1 truncate text-xs text-destructive select-text">
        {cleanupFailedNote(error)}
      </span>
      <Button variant="ghost" size="xs" onClick={actions.onCancelCleanupError}>
        Cancel
      </Button>
      <Button variant="ghost" size="xs" onClick={actions.onOpenCleanupConsole}>
        View output
      </Button>
      <Button variant="ghost" size="xs" onClick={actions.onRetryCleanup}>
        Retry
      </Button>
      <Button
        variant="ghost-destructive"
        size="xs"
        onClick={actions.onSkipCleanup}
      >
        <Trash2 />
        Skip cleanup
      </Button>
    </>
  );
}

function NeedsForceRow({
  errorMessage,
  busy,
  actions,
}: {
  errorMessage: string;
  busy: boolean;
  actions: WorktreeFooterActions;
}) {
  return (
    <>
      <InlineError
        message={errorMessage}
        title="Couldn't delete the worktree"
        className="flex-1 text-xs text-destructive"
      />
      <Button
        variant="ghost"
        size="xs"
        onClick={actions.onCancelForce}
        disabled={busy}
      >
        Cancel
      </Button>
      <Button
        variant="ghost-destructive"
        size="xs"
        className="shrink-0"
        disabled={busy}
        onClick={actions.onForceDelete}
      >
        <Trash2 />
        {busy ? "Deleting…" : "Force delete"}
      </Button>
    </>
  );
}

function CleanupRunningRow({
  cancelling,
  onCancelCleanup,
}: {
  cancelling: boolean;
  onCancelCleanup: () => void;
}) {
  return (
    <Button
      variant="ghost-destructive"
      size="xs"
      onClick={onCancelCleanup}
      disabled={cancelling}
      className="ml-auto shrink-0"
    >
      <Trash2 />
      {cancelling ? "Stopping…" : "Stop cleanup"}
    </Button>
  );
}

function NormalRow({
  worktree,
  confirmDelete,
  busy,
  deleteBlockedReason,
  agents,
  optionsMenu,
  onDelete,
}: {
  worktree: Worktree;
  confirmDelete: boolean;
  busy: boolean;
  deleteBlockedReason: string | undefined;
  agents: ReactNode;
  optionsMenu: ReactNode;
  onDelete: () => void;
}) {
  return (
    <div className="ml-auto flex items-center gap-3">
      {agents}
      {optionsMenu}
      {!worktree.isPrimary && (
        <FooterVerbView
          // Armed or deleting, the label stays: an icon alone can't ask
          // for the second click.
          rank={busy || confirmDelete ? undefined : LABEL_RANK.delete}
          icon={<Trash2 />}
          label={deleteButtonLabel(busy, confirmDelete)}
          variant="ghost-destructive"
          className="shrink-0"
          aria-pressed={confirmDelete}
          disabled={busy || deleteBlockedReason !== undefined}
          onClick={onDelete}
          tip={deleteBlockedReason}
        />
      )}
    </div>
  );
}

function deleteButtonLabel(busy: boolean, armed: boolean): string {
  if (busy) return "Deleting…";
  return armed ? "Confirm delete?" : "Delete worktree";
}
