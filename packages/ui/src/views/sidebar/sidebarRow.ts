import type {
  StackPosition,
  StackRail,
} from "@shigomori/contracts/pullRequestStack";
import type { DeviceIcon } from "@shigomori/contracts/deviceIcon";
import type {
  Project,
  PullRequest,
  Worktree,
} from "@shigomori/contracts/schemas";
import type { SidebarDeviceBadge } from "./DeviceBadgeView.tsx";

export const INBOX_SHELVES = [
  "agentWorking",
  "shelved",
  "merged",
  "hidden",
] as const;
export type InboxShelf = (typeof INBOX_SHELVES)[number];

export const SHELF_LABELS: Record<InboxShelf, string> = {
  agentWorking: "Agent working",
  shelved: "Shelved",
  merged: "Merged",
  hidden: "Hidden",
};

export const GROUP_SHELVES = ["agentWorking", "shelved", "hidden"] as const;
export type GroupShelf = (typeof GROUP_SHELVES)[number];

export interface RemoteProjectMember {
  deviceId: string;
  deviceLabel: string;
  deviceIcon: DeviceIcon;
  project: Project;
}

type SidebarRowKinds =
  | {
      kind: "project";
      key: string;
      groupId: string;
      groupKey: string;
      project: Project;
      local: boolean;
      expanded: boolean;
      folded?: boolean;
      branches?: number;
      devices: readonly SidebarDeviceBadge[];
      members: readonly RemoteProjectMember[];
      pinned: boolean;
      pinnedEnd?: boolean;
      folder: string | null;
      folders: readonly string[];
      section: string;
    }
  | {
      kind: "worktree";
      key: string;
      deviceId: string;
      worktree: Worktree;
      device?: SidebarDeviceBadge;
      mirror?: SidebarDeviceBadge;
      mirrorWorktreeId?: string;
      pr: PullRequest | undefined;
      stack: StackPosition | null;
      stackRail?: StackRail;
      shelf: GroupShelf | null;
      groupId: string;
    }
  // Project and PR are denormalized here to avoid a query observer per visible
  // row.
  | {
      kind: "inbox-worktree";
      key: string;
      deviceId: string;
      worktree: Worktree;
      project: Project;
      pr: PullRequest | undefined;
      stack: StackPosition | null;
      device: SidebarDeviceBadge | undefined;
      mirror?: SidebarDeviceBadge;
      mirrorWorktreeId?: string;
      shelf: InboxShelf | null;
    }
  | { kind: "worktree-skeleton"; key: string; groupId: string }
  | { kind: "worktree-error"; key: string; groupId: string }
  | {
      kind: "owner-header";
      key: string;
      ownerKey: string;
      label: string;
      count: number;
      expanded: boolean;
    }
  | {
      kind: "project-folder";
      key: string;
      section: string;
      foldKey: string;
      name: string;
      groupKeys: readonly string[];
      count: number;
      expanded: boolean;
    }
  | {
      kind: "worktree-group";
      key: string;
      groupId: string;
      groupKey: string;
      prefix: string;
      count: number;
      expanded: boolean;
    }
  | {
      kind: "group-shelf";
      key: string;
      groupId: string;
      groupKey: string;
      shelf: GroupShelf;
      count: number;
      expanded: boolean;
    }
  | {
      kind: "inbox-shelf";
      key: string;
      shelf: InboxShelf;
      count: number;
      expanded: boolean;
    }
  | {
      kind: "inbox-group";
      key: string;
      prefix: string;
      count: number;
      expanded: boolean;
    };

export type SidebarRow = SidebarRowKinds & {
  nested?: boolean;
};

export interface SidebarViewModel {
  rows: SidebarRow[];
  pinned?: SidebarRow;
  level?: string | null;
  // Null during loading so we never flash an empty state before data arrives.
  emptyMessage: string | null;
  revealKey: (
    projectId: string,
    worktreeId: string,
    deviceId: string,
  ) => string | null;
  // True for worktrees omitted by design (e.g. inbox excludes primaries).
  leftOut?: (worktreeId: string, deviceId: string) => boolean;
}

const ROW_SIZE_HINTS: Record<SidebarRow["kind"], number> = {
  project: 28,
  "owner-header": 32,
  "project-folder": 28,
  worktree: 49,
  "worktree-skeleton": 36,
  "worktree-error": 24,
  "worktree-group": 32,
  "group-shelf": 32,
  "inbox-worktree": 66,
  "inbox-shelf": 36,
  "inbox-group": 36,
};

// Match phone touch-target sizing from phone.css so unmeasured reveal scrolls
// don't land short.
const PHONE_ROW_SCALE = 1.15;
const PHONE_ROW_MIN = 44;
export function rowSizeHint(kind: SidebarRow["kind"], phone: boolean): number {
  const hint = ROW_SIZE_HINTS[kind];
  return phone
    ? Math.max(Math.round(hint * PHONE_ROW_SCALE), PHONE_ROW_MIN)
    : hint;
}

// Use padding, not margin, because the virtualizer measures offsetHeight.
// --row-gap is also read by WorktreeRow's stack rail.
const WORKTREE_ROW_GAP = "px-2 pb-(--row-gap) [--row-gap:--spacing(1)]";

export const ROW_LAYOUT: Record<SidebarRow["kind"], string> = {
  project: "px-2",
  "owner-header": "px-2",
  "project-folder": "px-2",
  worktree: WORKTREE_ROW_GAP,
  "worktree-skeleton": "px-2",
  "worktree-error": "px-2",
  "worktree-group": "px-2",
  "group-shelf": "px-2",
  "inbox-worktree": WORKTREE_ROW_GAP,
  "inbox-shelf": "px-2 pb-1",
  "inbox-group": "px-2 pb-1",
};

export type ProjectListRow = Extract<SidebarRow, { kind: "project" }>;

export interface ProjectSection {
  key: string;
  label: string | null;
  folder?: string;
  rows: ProjectListRow[];
}

export type Owner = { key: string; host: string; name: string; repo: string };

export function ownerOf(project: Project): Owner | null {
  const [host, owner, ...repo] = project.remote?.split("/") ?? [];
  if (!host || !owner || repo.length === 0) return null;
  return {
    key: `${host}/${owner}`.toLowerCase(),
    host,
    name: owner,
    repo: repo.join("/"),
  };
}
