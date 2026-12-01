import { ChevronDown } from "lucide-react";
import {
  DEVICE_ICON_LABELS,
  DEVICE_MARKS,
  DEVICE_SHAPES,
  type DeviceIcon,
} from "@shigomori/contracts/deviceIcon";
import { DeviceGlyphView, DeviceMarkView } from "../shared/DeviceGlyphView.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../primitives/dropdown-menu.tsx";
import type { StatusTone } from "../../primitives/status-dot.tsx";
import { cn } from "../../lib/utils.ts";

export function DeviceIconPickerView({
  icon,
  tone,
  label,
  detected,
  disabled,
  onPick,
}: {
  icon: DeviceIcon;
  tone: StatusTone;
  label: string;
  detected: DeviceIcon | undefined;
  disabled: boolean;
  onPick: (icon: DeviceIcon) => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`${label} icon: ${DEVICE_ICON_LABELS[icon]}. Change`}
        disabled={disabled}
        className="group relative -m-1 shrink-0 rounded-xl p-1 hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-60"
      >
        <DeviceMarkView icon={icon} tone={tone} size="lg" />
        <span className="absolute right-0 bottom-0 flex size-3.5 items-center justify-center rounded-full border border-border bg-card text-muted-foreground group-hover:text-foreground">
          <ChevronDown aria-hidden className="size-2.5" />
        </span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <IconTiles
          icons={DEVICE_SHAPES}
          picked={icon}
          detected={detected}
          onPick={onPick}
        />
        <DropdownMenuSeparator />
        <IconTiles
          icons={DEVICE_MARKS}
          picked={icon}
          detected={detected}
          onPick={onPick}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// Seven across: there are seven shapes, and the marks are a multiple of seven.
function IconTiles({
  icons,
  picked,
  detected,
  onPick,
}: {
  icons: readonly DeviceIcon[];
  picked: DeviceIcon;
  detected: DeviceIcon | undefined;
  onPick: (icon: DeviceIcon) => void;
}) {
  return (
    <div className="grid grid-cols-7 gap-0.5 p-1">
      {icons.map((option) => {
        const name = [
          DEVICE_ICON_LABELS[option],
          option === picked ? "(current)" : null,
          option === detected ? "(detected)" : null,
        ]
          .filter((part) => part !== null)
          .join(" ");
        return (
          <DropdownMenuItem
            key={option}
            aria-label={name}
            onClick={() => onPick(option)}
            className={cn(
              "size-9 justify-center p-0",
              option === picked && "bg-accent text-accent-foreground",
            )}
          >
            <DeviceGlyphView icon={option} className="size-4" />
          </DropdownMenuItem>
        );
      })}
    </div>
  );
}
