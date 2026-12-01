import { capitalized } from "@shigomori/contracts/words";
import { RefreshCw } from "lucide-react";
import type { DeviceIcon } from "@shigomori/contracts/deviceIcon";
import { DeviceMarkView } from "../shared/DeviceGlyphView.tsx";
import type { StatusTone } from "../../primitives/status-dot.tsx";
import { SimpleTooltip } from "../../primitives/tooltip.tsx";

export interface SidebarDeviceBadge {
  deviceId: string;
  label: string;
  icon: DeviceIcon;
  tone: StatusTone;
  // Only for the tooltip's wording: an unreachable device's rows are
  // its last known state, which the tone alone doesn't say.
  reachable: boolean;
}

export function DeviceBadgeView({ badge }: { badge: SidebarDeviceBadge }) {
  return (
    <SimpleTooltip
      tip={`${capitalized(badge.label)}${badge.reachable ? "" : " (not reachable right now, last known state)"}`}
    >
      <span className="inline-flex shrink-0" aria-label={`On ${badge.label}`}>
        <DeviceMarkView icon={badge.icon} tone={badge.tone} />
      </span>
    </SimpleTooltip>
  );
}

export function MirrorBadgeView({
  mirror,
  showBadge,
}: {
  mirror: SidebarDeviceBadge;
  showBadge: boolean;
}) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1">
      <SimpleTooltip tip={`Mirrored with ${mirror.label}`}>
        <RefreshCw
          aria-label={`Mirrored with ${mirror.label}`}
          className="size-3 text-emerald-600 dark:text-emerald-400"
        />
      </SimpleTooltip>
      {showBadge && <DeviceBadgeView badge={mirror} />}
    </span>
  );
}

export function DeviceBadgeClusterView({
  members,
}: {
  members: readonly { device: SidebarDeviceBadge }[];
}) {
  if (members.length === 0) return null;
  return (
    <span className="inline-flex shrink-0 items-center gap-1">
      {members.map(({ device }) => (
        <DeviceBadgeView key={device.deviceId} badge={device} />
      ))}
    </span>
  );
}
