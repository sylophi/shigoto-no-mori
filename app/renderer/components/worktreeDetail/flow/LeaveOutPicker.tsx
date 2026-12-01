import { type ReactNode, useState } from "react";
import {
  PathPickerModal,
  usePathSteps,
} from "@/components/shared/PathPickerModal";
import type { PathPickerProps } from "@shigomori/ui/views/shared/PathPickerView.tsx";
import type { PickerEntry } from "@shigomori/ui/views/shared/PathPickerView.tsx";
import type { SyncWorktreeFolderEntry } from "@shigomori/contracts/modules/sync";
import { useWorktreeFolder } from "@/hooks/remote/useWorktreeFolder";
import type { IgnoreSelection } from "@shigomori/contracts/leaveOutRule";
import {
  type IgnoredPaths,
  leaveOutEdit,
  LeaveOutPickerView,
  LeaveOutTrailingView,
} from "@shigomori/ui/views/worktreeDetail/flow/LeaveOutPickerView.tsx";

export type LeaveOutBrowsing = Pick<
  PathPickerProps<PickerEntry>,
  "renderTrailing" | "onClose"
>;

export type LeaveOutBrowse = (browsing: LeaveOutBrowsing) => ReactNode;

type BrowsedWorktree = { projectId: string; id: string; path: string };

export function browseWorktree(worktree: BrowsedWorktree): LeaveOutBrowse {
  return (browsing) => (
    <WorktreeFolderPicker worktree={worktree} {...browsing} />
  );
}

function WorktreeFolderPicker({
  worktree,
  ...browsing
}: LeaveOutBrowsing & { worktree: BrowsedWorktree }) {
  const steps = usePathSteps<SyncWorktreeFolderEntry>();
  const listing = useWorktreeFolder(
    worktree.projectId,
    worktree.id,
    steps.relative,
    true,
  );
  return (
    <PathPickerModal
      rootPath={worktree.path}
      emptyRootLabel="The worktree is empty."
      steps={steps}
      listing={listing}
      {...browsing}
    />
  );
}

function trailingOf({
  bringing,
  excepted,
  copy,
  full,
  toggle,
}: ReturnType<typeof leaveOutEdit>): LeaveOutBrowsing["renderTrailing"] {
  return (entry, path, insideIgnored) => (
    <LeaveOutTrailingView
      picked={excepted.has(path)}
      ignored={entry.ignored}
      // The engine never walks into a left-out folder, so a path under one
      // can't be brought alone.
      unreachable={bringing && insideIgnored}
      full={full}
      copy={copy}
      onPick={() => toggle(path)}
    />
  );
}

export function LeaveOutPicker({
  value,
  onChange,
  ignored,
  renderBrowser,
  disabled = false,
  note,
  children,
}: {
  value: IgnoreSelection;
  onChange: (next: IgnoreSelection) => void;
  ignored: IgnoredPaths;
  renderBrowser: LeaveOutBrowse;
  disabled?: boolean;
  note?: ReactNode;
  children?: ReactNode;
}) {
  // The browser modal owns Escape while it's up, so the dialog under it needs
  // no say.
  const [picking, setPicking] = useState(false);
  return (
    <LeaveOutPickerView
      value={value}
      onChange={onChange}
      ignored={ignored}
      disabled={disabled}
      note={note}
      onBrowse={() => setPicking(true)}
      browser={
        picking &&
        renderBrowser({
          renderTrailing: trailingOf(leaveOutEdit(value, onChange)),
          onClose: () => setPicking(false),
        })
      }
    >
      {children}
    </LeaveOutPickerView>
  );
}
