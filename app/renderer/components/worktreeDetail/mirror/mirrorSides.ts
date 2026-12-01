// Null also while the other side's ids aren't known yet (only a served stream
// says so).
import type { DeviceRosterEntry } from "@/components/shared/DeviceTabs";
import type { DeviceBarTab } from "@shigomori/ui/views/shared/DeviceTabBarView.tsx";
import type {
  MirrorCopyAt,
  WorktreeMirrorLink,
} from "@/hooks/remote/useMirrors";

type MirrorSide = "original" | "copy";

// Undefined for the page's own side.
export type MirrorSideTab = DeviceBarTab & { at: MirrorCopyAt | undefined };

export function mirrorSideTabs(
  links: readonly Pick<
    WorktreeMirrorLink,
    "runnerDeviceId" | "otherDeviceId" | "otherCopy"
  >[],
  deviceId: string,
  roster: readonly DeviceRosterEntry[],
): MirrorSideTab[] | null {
  const others = new Map<string, { side: MirrorSide; at: MirrorCopyAt }>();
  for (const link of links) {
    if (link.otherCopy !== undefined && link.otherDeviceId !== deviceId) {
      others.set(link.otherDeviceId, {
        side: link.runnerDeviceId === deviceId ? "copy" : "original",
        at: link.otherCopy,
      });
    }
  }
  const ownSide: MirrorSide = links.some(
    (link) => link.runnerDeviceId === deviceId,
  )
    ? "original"
    : "copy";
  const originals: MirrorSideTab[] = [];
  const copies: MirrorSideTab[] = [];
  for (const entry of roster) {
    const other = others.get(entry.deviceId);
    if (entry.deviceId !== deviceId && other === undefined) continue;
    const side = other?.side ?? ownSide;
    (side === "original" ? originals : copies).push({
      ...entry,
      note: side,
      at: other?.at,
    });
  }
  if (originals.length + copies.length < 2) return null;
  const [firstCopy] = copies;
  if (firstCopy !== undefined && originals.length > 0) {
    firstCopy.arrowBefore = true;
  }
  return [...originals, ...copies];
}
