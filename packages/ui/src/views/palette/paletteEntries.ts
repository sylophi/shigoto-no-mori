import type { LucideIcon } from "lucide-react";
import type {
  Project,
  PullRequest,
  Worktree,
} from "@shigomori/contracts/schemas";
import type { SidebarDeviceBadge } from "../sidebar/DeviceBadgeView.tsx";
import type { InboxShelf } from "../sidebar/sidebarRow.ts";

export interface PaletteEntry {
  // The sidebar's own row key, so a worktree has one identity in both.
  key: string;
  deviceId: string;
  worktree: Worktree;
  project: Project;
  // Undefined for this machine's own.
  device: SidebarDeviceBadge | undefined;
  // That side's row folds into this one.
  mirror: SidebarDeviceBadge | undefined;
  pr: PullRequest | undefined;
  // Matches a hidden-worktree prefix: listed only for a query.
  hidden: boolean;
  // Still found, but below the work in progress.
  shelf: InboxShelf | null;
}

// One row per sidebar group, however many machines hold it.
export interface PaletteProject {
  key: string;
  // This device's checkout when it has one.
  project: Project;
  deviceId: string;
  device: SidebarDeviceBadge | undefined;
  // Undefined for a project with none, whose ↩ is its new-worktree page.
  lead: PaletteEntry | undefined;
  worktreeCount: number;
  deviceCount: number;
}

export interface PalettePage {
  key: string;
  label: string;
  icon: LucideIcon;
  // Settings, for a section of it. The query can name it by this too
  // ("settings appearance").
  parent?: string;
  aliases?: readonly string[];
  keys?: string;
  open: () => void;
}

export type PaletteRow =
  | { kind: "worktree"; key: string; entry: PaletteEntry }
  | { kind: "project"; key: string; item: PaletteProject }
  | { kind: "page"; key: string; page: PalettePage }
  | {
      kind: "create";
      key: string;
      branch: string;
      // The first is the one ↩ picks.
      targets: [Project, ...Project[]];
    };
