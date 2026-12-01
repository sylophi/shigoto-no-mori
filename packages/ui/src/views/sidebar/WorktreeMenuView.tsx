// The list mounts only while the menu is open, so a row carries no more
// than the root.
import type { ReactElement, ReactNode } from "react";
import {
  Archive,
  ArchiveRestore,
  Copy,
  GitPullRequest,
  ListTree,
  RefreshCw,
  Shovel,
  Trash2,
} from "lucide-react";
import { useOutside } from "../../outside.tsx";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
} from "../../primitives/context-menu.tsx";
import {
  DropdownMenuArmedLabel,
  DropdownMenuCheckboxItem,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "../../primitives/dropdown-menu.tsx";

export function WorktreeMenuView({
  row,
  onOpenChange,
  children,
}: {
  // An element for the trigger to `render`, so it wraps no extra div.
  row: ReactElement;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}) {
  return (
    <ContextMenu onOpenChange={onOpenChange}>
      <ContextMenuTrigger render={row} />
      <ContextMenuContent>{children}</ContextMenuContent>
    </ContextMenu>
  );
}

export function WorktreeMenuLeadView({
  onGoToProject,
  pullRequest,
  path,
  branch,
}: {
  onGoToProject?: () => void;
  pullRequest?: { number: number; url: string };
  path: string;
  branch?: string;
}) {
  const { openUrl } = useOutside();
  return (
    <>
      {onGoToProject && (
        <DropdownMenuItem onClick={onGoToProject}>
          <ListTree />
          Go to project
        </DropdownMenuItem>
      )}
      {pullRequest && (
        <DropdownMenuItem
          onClick={() => openUrl(pullRequest.url, "Couldn't open pull request")}
        >
          <GitPullRequest />
          Open pull request #{pullRequest.number}
        </DropdownMenuItem>
      )}
      <DropdownMenuItem
        onClick={() => void navigator.clipboard.writeText(path)}
      >
        <Copy />
        Copy path
      </DropdownMenuItem>
      {branch !== undefined && (
        <DropdownMenuItem
          onClick={() => void navigator.clipboard.writeText(branch)}
        >
          <Copy />
          Copy branch name
        </DropdownMenuItem>
      )}
    </>
  );
}

export function WorktreeMenuTransfersView({
  onMirroring,
  mirror,
  onTransplant,
}: {
  onMirroring?: () => void;
  mirror?: { disabled: boolean; onClick: () => void };
  onTransplant?: () => void;
}) {
  if (!onMirroring && !mirror && !onTransplant) return null;
  return (
    <>
      <DropdownMenuSeparator />
      {onMirroring && (
        <DropdownMenuItem onClick={onMirroring}>
          <RefreshCw />
          Mirroring…
        </DropdownMenuItem>
      )}
      {mirror && (
        <DropdownMenuItem disabled={mirror.disabled} onClick={mirror.onClick}>
          <RefreshCw />
          Mirror…
        </DropdownMenuItem>
      )}
      {onTransplant && (
        <DropdownMenuItem onClick={onTransplant}>
          <Shovel />
          Transplant…
        </DropdownMenuItem>
      )}
    </>
  );
}

export function WorktreeMenuManageView({
  autoPull,
  shelve,
  remove,
}: {
  autoPull: {
    checked: boolean;
    disabled: boolean;
    onChange: (autoPull: boolean) => void;
  };
  shelve?: {
    checked: boolean;
    disabled: boolean;
    onChange: (shelved: boolean) => void;
  };
  remove?: { armed: boolean; disabled: boolean; onClick: () => void };
}) {
  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuCheckboxItem
        checked={autoPull.checked}
        disabled={autoPull.disabled}
        onCheckedChange={autoPull.onChange}
      >
        <RefreshCw />
        Auto-pull
      </DropdownMenuCheckboxItem>
      {shelve && (
        <DropdownMenuItem
          disabled={shelve.disabled}
          onClick={() => shelve.onChange(!shelve.checked)}
        >
          {shelve.checked ? <ArchiveRestore /> : <Archive />}
          {shelve.checked ? "Unshelve" : "Shelve"}
        </DropdownMenuItem>
      )}
      {remove && (
        <DropdownMenuItem
          variant="destructive"
          disabled={remove.disabled}
          closeOnClick={remove.armed}
          onClick={(event) => {
            if (!remove.armed) event.preventDefault();
            remove.onClick();
          }}
        >
          <Trash2 />
          <DropdownMenuArmedLabel
            armed={remove.armed}
            label="Delete worktree"
            armedLabel="Confirm delete?"
          />
        </DropdownMenuItem>
      )}
    </>
  );
}
