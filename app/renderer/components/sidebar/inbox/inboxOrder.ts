import { useEffect } from "react";
import { createExternalStore } from "@shigomori/ui/lib/externalStore.ts";
import type { SidebarRow } from "@shigomori/ui/views/sidebar/sidebarRow.ts";

type InboxWorktreeRow = Extract<SidebarRow, { kind: "inbox-worktree" }>;

// Read at the moment of the move, never subscribed to: the rows are rebuilt
// on every sidebar render.
const store = createExternalStore<readonly SidebarRow[] | null>(null);

export function useShareInboxOrder(
  rows: readonly SidebarRow[],
  showing: boolean,
): void {
  useEffect(() => {
    if (!showing) return;
    store.publish(rows);
    return () => store.publish(null);
  });
}

export function inboxShowing(): boolean {
  return store.get() !== null;
}

// `gone` names worktrees on `deviceId`, since a worktree id is only unique per
// device.
export function inboxTopRow(
  deviceId: string,
  gone: readonly string[],
): InboxWorktreeRow | undefined {
  return store
    .get()
    ?.find(
      (row): row is InboxWorktreeRow =>
        row.kind === "inbox-worktree" &&
        row.device?.reachable !== false &&
        !(row.deviceId === deviceId && gone.includes(row.worktree.id)),
    );
}
