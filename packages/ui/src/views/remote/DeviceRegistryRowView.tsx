import type { ReactNode } from "react";
import { AlertTriangle, Trash2 } from "lucide-react";
import type { TunnelState } from "@shigomori/contracts/modules/hub";
import type { DeviceInfo } from "@shigomori/contracts/hubProtocol";
import { Button } from "../../primitives/button.tsx";
import { RowTag } from "../../primitives/row-tag.tsx";
import { StatusDot, TONE_TEXT } from "../../primitives/status-dot.tsx";
import { SimpleTooltip } from "../../primitives/tooltip.tsx";
import type { CommandAccess } from "../../lib/commandAccessCopy.ts";
import { abbreviateId } from "../../lib/abbreviateId.ts";
import { peerReadOnlyNote } from "../../lib/commandAccessCopy.ts";
import { cn } from "../../lib/utils.ts";
import { deviceTraits } from "../../lib/deviceTraits.ts";
import { DeviceRenameButtonView } from "./DeviceNameFieldView.tsx";
import { tunnelNote, type DeviceRowStatus } from "./deviceRegistryStatus.ts";

export type RowDevice = Pick<DeviceInfo, "deviceId" | "platform">;

export function deviceRowLabels({
  device,
  isThisDevice,
  name,
  showId,
}: {
  device: RowDevice;
  isThisDevice: boolean;
  name: string;
  showId: boolean;
}) {
  const traits = deviceTraits(device.platform);
  const namedDevice = showId
    ? `${name} ${abbreviateId(device.deviceId)}`
    : name;
  return {
    traits,
    namedDevice,
    controlLabel: isThisDevice ? traits.selfLabel : namedDevice,
  };
}

export function DeviceRegistryRowView({
  device,
  isThisDevice,
  name,
  showId,
  status,
  appVersion,
  tunnel,
  access,
  renaming,
  confirming,
  revokePending,
  onRename,
  onRemove,
  onCancelRemove,
  outdated,
  iconPicker,
  nameField,
  hosts,
  exposure,
}: {
  device: RowDevice;
  isThisDevice: boolean;
  name: string;
  showId: boolean;
  status: DeviceRowStatus;
  appVersion: string;
  tunnel: TunnelState | undefined;
  access: CommandAccess;
  renaming: boolean;
  confirming: boolean;
  revokePending: boolean;
  onRename: () => void;
  onRemove: () => void;
  onCancelRemove: () => void;
  outdated: { note: string; update: ReactNode } | null;
  iconPicker: ReactNode;
  nameField: ReactNode;
  hosts: ReactNode;
  exposure: ReactNode;
}) {
  const { traits, namedDevice, controlLabel } = deviceRowLabels({
    device,
    isThisDevice,
    name,
    showId,
  });
  const readOnlyHere =
    !isThisDevice &&
    traits.exposable &&
    status.reachable &&
    !access.isLoading &&
    !access.granted;
  const note = isThisDevice
    ? tunnelNote(tunnel)
    : readOnlyHere
      ? peerReadOnlyNote(name)
      : null;

  return (
    <li className="flex flex-col gap-3 py-5 first:pt-1 last:pb-1">
      <div className="flex gap-3.5">
        {iconPicker}

        <div className="flex min-w-0 flex-1 flex-wrap items-start justify-between gap-x-3 gap-y-2">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
              {nameField}
              {isThisDevice && !renaming && <RowTag>{traits.selfLabel}</RowTag>}
              {showId && (
                <SimpleTooltip tip={device.deviceId}>
                  <span className="font-mono text-2xs text-muted-foreground/70 select-text">
                    {abbreviateId(device.deviceId)}
                  </span>
                </SimpleTooltip>
              )}
            </div>

            <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
              <StatusDot
                tone={status.tone}
                label={
                  <span
                    className={cn(
                      "text-xs font-medium",
                      TONE_TEXT[status.tone],
                    )}
                  >
                    {status.label}
                  </span>
                }
              />
              <span>{traits.spec(appVersion)}</span>
            </p>
          </div>

          {!confirming && !renaming && (
            <div className="flex shrink-0 items-center gap-1">
              <DeviceRenameButtonView
                label={isThisDevice ? controlLabel.toLowerCase() : controlLabel}
                onClick={onRename}
              />
              {!isThisDevice && (
                <Button
                  // Self-removal isn't offered because revoking this device's
                  // credential would leave the session alive without a device.
                  variant="ghost-destructive"
                  size="xs"
                  className="text-muted-foreground"
                  aria-label={`Remove ${namedDevice} from account`}
                  onClick={onRemove}
                >
                  <Trash2 />
                  Remove
                </Button>
              )}
            </div>
          )}
        </div>
      </div>

      {note !== null && <p className="text-xs text-muted-foreground">{note}</p>}

      {outdated !== null && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <p className={cn("min-w-0 flex-1 basis-64 text-xs", TONE_TEXT.amber)}>
            {outdated.note}
          </p>
          {outdated.update}
        </div>
      )}

      {traits.hostsProjects && hosts}

      {confirming ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2.5 text-xs text-rose-700 dark:text-rose-300">
          <AlertTriangle aria-hidden className="size-4 shrink-0" />
          <p className="min-w-0 flex-1 basis-64">
            <span className="font-medium">
              Remove {namedDevice} from your account?
            </span>{" "}
            It loses access the moment it next connects, and its projects
            disappear from your sidebar. Worktrees and files on the machine
            itself are left alone. Pair again to undo.
          </p>
          <div className="ml-auto flex shrink-0 items-center gap-1.5">
            <Button
              variant="ghost"
              size="xs"
              disabled={revokePending}
              onClick={onCancelRemove}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              size="xs"
              disabled={revokePending}
              onClick={onRemove}
            >
              {revokePending ? "Removing…" : "Remove device"}
            </Button>
          </div>
        </div>
      ) : (
        exposure
      )}
    </li>
  );
}

export function ExposureSwitchesView({ children }: { children: ReactNode }) {
  return <div className="flex flex-col gap-3">{children}</div>;
}
