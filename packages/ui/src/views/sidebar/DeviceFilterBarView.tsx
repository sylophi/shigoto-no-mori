import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import type { DeviceIcon } from "@shigomori/contracts/deviceIcon";
import { DeviceLeadView } from "../shared/DeviceGlyphView.tsx";
import type { DeviceRosterEntry } from "../../lib/deviceRoster.ts";
import { Button } from "../../primitives/button.tsx";
import type { StatusTone } from "../../primitives/status-dot.tsx";
import { SimpleTooltip } from "../../primitives/tooltip.tsx";
import { useRevealPicked } from "../../hooks/useRevealPicked.ts";
import { deviceAbbrev } from "../../lib/deviceAbbrev.ts";
import { deviceTitle } from "../../lib/deviceStatus.ts";
import { cn } from "../../lib/utils.ts";

export const ALL_DEVICES = "all";

type Pill = {
  id: string;
  icon: DeviceIcon | null;
  label: string;
  ariaLabel: string;
  tone: StatusTone | null;
};

function pillFor(choice: DeviceRosterEntry, checked: boolean): Pill {
  return {
    id: choice.deviceId,
    icon: choice.icon,
    label: checked ? choice.label : deviceAbbrev(choice.label),
    ariaLabel: deviceTitle(choice.label, choice.status),
    tone: choice.status?.tone ?? null,
  };
}

export function DeviceFilterBarView({
  choices,
  selectedId,
  onPick,
}: {
  choices: readonly DeviceRosterEntry[];
  selectedId: string;
  onPick: (deviceId: string | null) => void;
}) {
  const pills: Pill[] = [
    {
      id: ALL_DEVICES,
      icon: null,
      label: "All",
      ariaLabel: "Every device",
      tone: null,
    },
    ...choices.map((choice) => pillFor(choice, choice.deviceId === selectedId)),
  ];
  const pick = (id: string) => onPick(id === ALL_DEVICES ? null : id);
  const listRef = useRevealPicked(
    selectedId,
    pills.map((pill) => pill.id),
  );
  if (choices.length < 2) return null;

  return (
    <RadioGroup
      ref={listRef}
      value={selectedId}
      onValueChange={(id) => pick(id as string)}
      aria-label="Show worktrees on"
      data-slot="sidebar-device-filter"
      // Scrolls sideways past the edge rather than wrapping, so the
      // list below keeps its place however many machines there are.
      className="flex shrink-0 [scrollbar-width:none] gap-1 overflow-x-auto px-2 pb-1.5"
    >
      {pills.map((pill) => {
        const checked = pill.id === selectedId;
        return (
          <Radio.Root
            key={pill.id}
            value={pill.id}
            nativeButton
            render={<Button variant="outline" size="xs" />}
            aria-label={pill.ariaLabel}
            className={cn(
              "font-normal",
              checked &&
                "border-transparent bg-accent text-accent-foreground hover:bg-accent hover:text-accent-foreground dark:bg-accent dark:hover:bg-accent",
            )}
          >
            {pill.icon && (
              <DeviceLeadView icon={pill.icon} tone={pill.tone} size="xs" />
            )}
            <SimpleTooltip whenTruncated tip={pill.label}>
              <span className="max-w-32 truncate">{pill.label}</span>
            </SimpleTooltip>
          </Radio.Root>
        );
      })}
    </RadioGroup>
  );
}
