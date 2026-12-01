import { Fragment, type ReactNode } from "react";
import { Tabs } from "@base-ui/react/tabs";
import { ArrowRight, MonitorSmartphone } from "lucide-react";
import type { DeviceIcon } from "@shigomori/contracts/deviceIcon";
import { DEVICE_PILL_CLASS } from "./DeviceChipView.tsx";
import { DeviceLeadView } from "./DeviceGlyphView.tsx";
import { EmptyPanel } from "../../primitives/empty-panel.tsx";
import { SimpleTooltip } from "../../primitives/tooltip.tsx";
import { useRevealPicked } from "../../hooks/useRevealPicked.ts";
import type { DeviceStatusView } from "../../lib/deviceStatus.ts";
import { cn, dragRegion } from "../../lib/utils.ts";

export const ALL_DEVICES_TAB_ID = "all-devices";

export type DeviceBarTab = {
  deviceId: string;
  label: string;
  icon: DeviceIcon;
  status: DeviceStatusView | null;
  note?: string;
  arrowBefore?: boolean;
  badge?: ReactNode;
  disabledReason?: string;
};

export function DeviceTabBarView({
  tabs,
  selectedId,
  onSelect,
  allDevicesTab = false,
  devicesDisabled = false,
  trailing,
  className,
}: {
  tabs: readonly DeviceBarTab[];
  selectedId: string;
  onSelect: (deviceId: string) => void;
  allDevicesTab?: boolean;
  devicesDisabled?: boolean;
  trailing?: ReactNode;
  className?: string;
}) {
  const pills = [
    ...(allDevicesTab
      ? [
          {
            id: ALL_DEVICES_TAB_ID,
            lead: <MonitorSmartphone className="size-3.5 shrink-0" />,
            label: "All devices",
            note: undefined,
            arrowBefore: false,
            badge: undefined,
            disabled: false,
            disabledReason: undefined,
          },
        ]
      : []),
    ...tabs.map((tab) => ({
      id: tab.deviceId,
      lead: <DeviceLeadView icon={tab.icon} tone={tab.status?.tone} />,
      label: tab.label,
      note: tab.note,
      arrowBefore: tab.arrowBefore === true,
      badge: tab.badge,
      disabled: devicesDisabled || tab.disabledReason !== undefined,
      disabledReason: tab.disabledReason,
    })),
  ];
  const listRef = useRevealPicked(
    selectedId,
    pills.map((pill) => pill.id),
  );

  return (
    <Tabs.Root
      ref={listRef}
      value={selectedId}
      onValueChange={(id: string) => onSelect(id)}
      className={cn(
        "flex [scrollbar-width:none] items-center gap-1.5 overflow-x-auto px-6 phone:px-4",
        className,
      )}
    >
      <Tabs.List
        activateOnFocus
        aria-label="Device"
        className="flex items-center gap-1.5"
      >
        {pills.map((pill) => {
          const selected = pill.id === selectedId;
          return (
            <Fragment key={pill.id}>
              {pill.arrowBefore && (
                <ArrowRight
                  aria-hidden
                  className="size-3.5 shrink-0 text-muted-foreground"
                />
              )}
              <SimpleTooltip tip={pill.disabledReason}>
                <Tabs.Tab
                  value={pill.id}
                  disabled={pill.disabled}
                  data-slot="device-chip"
                  // Carve clicks out of the window title-bar drag region.
                  style={dragRegion("no-drag")}
                  className={cn(
                    DEVICE_PILL_CLASS,
                    "transition-colors",
                    selected
                      ? "border-transparent bg-accent text-accent-foreground"
                      : pill.disabled
                        ? "cursor-not-allowed opacity-50"
                        : "hover:text-foreground",
                  )}
                >
                  {pill.lead}
                  {/* Omit truncation tooltip when disabledReason is set so it doesn't shadow the outer tooltip. */}
                  <SimpleTooltip
                    whenTruncated
                    tip={
                      pill.disabledReason === undefined ? pill.label : undefined
                    }
                  >
                    <span className="max-w-40 truncate">{pill.label}</span>
                  </SimpleTooltip>
                  {pill.note !== undefined && (
                    <span
                      className={cn(
                        "text-2xs",
                        selected ? "opacity-70" : "text-muted-foreground/70",
                      )}
                    >
                      {pill.note}
                    </span>
                  )}
                  {pill.badge}
                </Tabs.Tab>
              </SimpleTooltip>
            </Fragment>
          );
        })}
      </Tabs.List>
      {trailing !== undefined && (
        <div
          style={dragRegion("no-drag")}
          className="ml-auto flex shrink-0 self-stretch"
        >
          {trailing}
        </div>
      )}
    </Tabs.Root>
  );
}

export function DeviceTabNoteView({ note }: { note: string }) {
  return (
    <div className="p-6 phone:p-4">
      <EmptyPanel>{note}</EmptyPanel>
    </div>
  );
}

export function StaleDeviceNoteView({ note }: { note: string }) {
  return (
    <p className="border-b border-amber-500/30 bg-amber-500/10 px-6 py-2 text-xs text-amber-700 dark:text-amber-300 phone:px-4">
      {note} Showing the last state it sent.
    </p>
  );
}
