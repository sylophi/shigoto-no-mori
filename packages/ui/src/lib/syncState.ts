// The remote marker's "Up to date" stays outside on purpose: it is the marker's
// own.
import type { SyncTone } from "../views/worktreeDetail/SyncActionButtonView.tsx";
import {
  ArrowDown,
  ArrowDownUp,
  ArrowUp,
  CloudUpload,
  GitCompareArrows,
  type LucideIcon,
} from "lucide-react";
import { assertNever } from "./utils.ts";
import { pluralize } from "@shigomori/contracts/words";
import {
  deriveRemoteSyncState,
  syncWaitsForCleanTree,
  type RemoteSyncState,
  type Worktree,
} from "@shigomori/contracts/schemas";

interface SyncBadge {
  Icon: LucideIcon;
  tone: SyncTone;
  count?: string;
  tip: string;
  label: string;
}

// The one git move that is safe to offer without a confirm.
export interface SyncMove {
  key: "push" | "pull" | "publish" | "pullAndPush";
  Icon: LucideIcon;
  tone: SyncTone;
  label: string;
  compactLabel: string;
  tip?: string;
  // The button stays up, disabled, so the move is still discoverable.
  disabledReason?: string;
  arrowsInLabel?: boolean;
}

interface SyncHeld {
  label: string;
  compactLabel?: string;
  tip: string;
  Icon?: LucideIcon;
}

interface SyncStateView {
  badge: SyncBadge | null;
  move: SyncMove | null;
  held: SyncHeld | null;
  owed: string | null;
}

const PULL_AND_PUSH_RUNS =
  "git pull --rebase, or a merge where the branch holds one or a rebase conflicts, then git push";

const both = (ahead: number, behind: number) => `↑${ahead}↓${behind}`;

function syncStateView(state: RemoteSyncState): SyncStateView {
  switch (state.kind) {
    case "detached":
      return { badge: null, move: null, held: null, owed: null };
    case "synced":
      return {
        badge: null,
        move: null,
        held: null,
        owed: "Everything is committed and pushed.",
      };
    case "publish": {
      const look = { Icon: CloudUpload, tone: "violet" } as const;
      return {
        // No badge without a remote: it would be noise on every personal repo.
        badge: state.canPublish
          ? {
              ...look,
              tip: "Branch not yet published",
              label: "Unpublished branch",
            }
          : null,
        move: {
          ...look,
          key: "publish",
          label: "Publish branch",
          compactLabel: "Publish",
          disabledReason: state.canPublish
            ? undefined
            : "No git remote is configured for this project",
        },
        held: null,
        owed: state.canPublish ? "This branch isn't on the remote yet." : null,
      };
    }
    case "ahead": {
      const look = { Icon: ArrowUp, tone: "emerald" } as const;
      const commits = pluralize(state.ahead, "commit");
      return {
        badge: {
          ...look,
          count: `${state.ahead}`,
          tip: `${commits} to push`,
          label: `${state.ahead} ahead`,
        },
        move: {
          ...look,
          key: "push",
          label: `Push ${commits}`,
          compactLabel: `Push ${state.ahead}`,
        },
        held: null,
        owed: `${commits} not pushed yet.`,
      };
    }
    case "behind": {
      const look = { Icon: ArrowDown, tone: "sky" } as const;
      const commits = pluralize(state.behind, "commit");
      return {
        badge: {
          ...look,
          count: `${state.behind}`,
          tip: `${commits} to pull`,
          label: `${state.behind} behind`,
        },
        move: {
          ...look,
          key: "pull",
          label: `Pull ${commits}`,
          compactLabel: `Pull ${state.behind}`,
        },
        held: {
          label: `${commits} to pull`,
          compactLabel: `${state.behind} to pull`,
          Icon: ArrowDown,
          tip: `${commits} to pull. Commit or discard your changes to pull.`,
        },
        owed: `${commits} to pull.`,
      };
    }
    case "pullAndPush": {
      const look = { Icon: ArrowDownUp, tone: "indigo" } as const;
      const { ahead, behind } = state;
      return {
        badge: {
          ...look,
          count: `${ahead}/${behind}`,
          tip: `Mergeable: ${ahead} ahead, ${behind} behind`,
          label: `${ahead} ahead, ${behind} behind`,
        },
        move: {
          ...look,
          key: "pullAndPush",
          label: `Pull and push ${both(ahead, behind)}`,
          compactLabel: `Pull, push ${both(ahead, behind)}`,
          arrowsInLabel: true,
          tip: PULL_AND_PUSH_RUNS,
        },
        held: {
          label: `${both(ahead, behind)} to pull and push`,
          compactLabel: both(ahead, behind),
          tip: `${pluralize(ahead, "commit")} to push and ${pluralize(behind, "commit")} to pull. Commit or discard your changes to pull and push.`,
        },
        owed: `${pluralize(ahead, "commit")} to push, ${pluralize(behind, "commit")} to pull.`,
      };
    }
    case "diverged": {
      const { ahead, behind } = state;
      return {
        badge: {
          Icon: GitCompareArrows,
          tone: "rose",
          count: `${ahead}/${behind}`,
          tip: `Diverged: ${ahead} ahead, ${behind} behind`,
          label: `Diverged ${ahead}/${behind}`,
        },
        // Merging conflicts, so there is no one-click move.
        move: null,
        held: {
          label: `Diverged ${both(ahead, behind)}`,
          compactLabel: both(ahead, behind),
          tip: `History has split: ${ahead} local, ${behind} remote. Commit or discard your changes to merge or pick which side wins.`,
        },
        owed: "History has split from the remote. Merge it or pick which side wins below.",
      };
    }
    default:
      return assertNever(state);
  }
}

export type WorktreeSyncView = SyncStateView & {
  state: RemoteSyncState;
  // Uncommitted changes, or ones that couldn't be read, hold the move back.
  waiting: boolean;
};

export function worktreeSyncView(worktree: Worktree): WorktreeSyncView {
  const state = deriveRemoteSyncState(worktree);
  const view = syncStateView(state);
  const waiting = worktree.changedCount !== 0 && syncWaitsForCleanTree(state);
  return { ...view, state, waiting, move: waiting ? null : view.move };
}

// A rebase or merge needs a clean tree, so the move waits rather than fail
// after the click.
export function canSyncFromPrimary(worktree: Worktree): boolean {
  return (
    !worktree.isPrimary &&
    !worktree.detached &&
    worktree.changedCount === 0 &&
    worktree.behindPrimary > 0
  );
}
