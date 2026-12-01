import { MACHINE_FALLBACK_ICON } from "@shigomori/contracts/deviceIcon";
import {
  isAgentWorking,
  type Project,
  type PullRequest,
  type Worktree,
} from "@shigomori/contracts/schemas";
import { peerProjectKey } from "@shigomori/contracts/schemas/config";
import { isHiddenByPrefix } from "@shigomori/contracts/sharedSettings";
import type { SidebarDeviceBadge } from "../views/sidebar/DeviceBadgeView.tsx";
import type { GroupShelf, InboxShelf } from "../views/sidebar/sidebarRow.ts";
import { UNNAMED_DEVICE } from "./deviceRoster.ts";

export interface ForestDevice extends SidebarDeviceBadge {
  isThisDevice: boolean;
}

export type DeviceRef = Pick<ForestDevice, "deviceId" | "isThisDevice">;

export interface ForestItem {
  device: ForestDevice;
  project: Project;
  worktrees: readonly Worktree[];
  listing: "ready" | "loading" | "error";
  pullRequests: Record<string, PullRequest>;
  showPrimaryInInbox: boolean | undefined;
}

export interface WorktreeAt {
  deviceId: string;
  worktreeId: string;
}

export const worktreeAt = (deviceId: string, worktreeId: string) =>
  `${deviceId}/${worktreeId}`;

export interface MirrorPair {
  kept: WorktreeAt;
  folded: WorktreeAt;
}

export function mirrorPairsOf(pairs: readonly MirrorPair[]): {
  keptOf: Map<string, string>;
  foldedOf: Map<string, WorktreeAt>;
} {
  const keptOf = new Map<string, string>();
  const foldedOf = new Map<string, WorktreeAt>();
  for (const { kept, folded } of pairs) {
    const keptAt = worktreeAt(kept.deviceId, kept.worktreeId);
    keptOf.set(worktreeAt(folded.deviceId, folded.worktreeId), keptAt);
    foldedOf.set(keptAt, folded);
  }
  return { keptOf, foldedOf };
}

export function mirrorBadgeOf(
  folded: WorktreeAt | undefined,
  deviceBadges: ReadonlyMap<string, SidebarDeviceBadge>,
): SidebarDeviceBadge | undefined {
  if (folded === undefined) return undefined;
  return (
    deviceBadges.get(folded.deviceId) ?? {
      deviceId: folded.deviceId,
      label: UNNAMED_DEVICE,
      icon: MACHINE_FALLBACK_ICON,
      tone: "slate",
      reachable: false,
    }
  );
}

export function deviceFiling(
  picked: string | null,
  pairs: readonly MirrorPair[],
): (deviceId: string, worktreeId: string) => boolean {
  const paired = new Set<string>();
  for (const { kept, folded } of pairs) {
    if (kept.deviceId === picked)
      paired.add(worktreeAt(folded.deviceId, folded.worktreeId));
    if (folded.deviceId === picked)
      paired.add(worktreeAt(kept.deviceId, kept.worktreeId));
  }
  return (deviceId, worktreeId) =>
    picked === null ||
    deviceId === picked ||
    paired.has(worktreeAt(deviceId, worktreeId));
}

export function groupShelfOf(
  worktree: Worktree,
  prefixes: readonly string[],
  allowAgentWorking: boolean,
): GroupShelf | null {
  if (isAgentWorking(worktree, allowAgentWorking)) return "agentWorking";
  if (worktree.shelved) return "shelved";
  return isHiddenByPrefix(worktree, prefixes) ? "hidden" : null;
}

export function worktreeShelfOf(
  worktree: Worktree,
  pr: PullRequest | undefined,
  prefixes: readonly string[],
  allowAgentWorking: boolean,
): InboxShelf | null {
  if (worktree.isPrimary) return null;
  const shelf = groupShelfOf(worktree, prefixes, allowAgentWorking);
  if (shelf !== null) return shelf;
  if (worktree.mergedIntoPrimary || pr?.state === "MERGED") return "merged";
  return null;
}

// Missing local projects fall back to project.id so they do not group with
// healthy peer checkouts.
export function projectGroupKey(project: Project, device: DeviceRef): string {
  if (!device.isThisDevice)
    return project.identity ?? peerProjectKey(device.deviceId, project.id);
  return project.pathExists !== false && project.identity != null
    ? project.identity
    : project.id;
}

export const groupKeyOf = ({ project, device }: ForestItem) =>
  projectGroupKey(project, device);

export interface ForestGroup {
  id: string;
  key: string;
  items: [ForestItem, ...ForestItem[]];
}

// A repo registered twice locally splits into two groups, keying the duplicate
// by project.id.
export function forestGroups(items: readonly ForestItem[]): ForestGroup[] {
  const groups: ForestGroup[] = [];
  const byKey = new Map<string, ForestGroup>();
  for (const item of items) {
    const key = groupKeyOf(item);
    const held = byKey.get(key);
    const again =
      item.device.isThisDevice &&
      held?.items.some((other) => other.device.isThisDevice);
    if (held && !again) {
      held.items.push(item);
      continue;
    }
    const group: ForestGroup = {
      id: held ? item.project.id : key,
      key,
      items: [item],
    };
    if (!held) byKey.set(key, group);
    groups.push(group);
  }
  return groups;
}

export const worktreeRowKey = (device: DeviceRef, worktreeId: string) =>
  device.isThisDevice
    ? `w:${worktreeId}`
    : `rw:${device.deviceId}:${worktreeId}`;
