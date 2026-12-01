import { useId } from "react";
import { Switch } from "../../primitives/switch.tsx";
import { cn } from "../../lib/utils.ts";
import { usersAlone, type UsersAloneReason } from "../../lib/usersAlone.ts";

interface ToggleRowProps {
  checked: boolean;
  onCheckedChange: (next: boolean) => void;
  label: React.ReactNode;
  description?: React.ReactNode;
  disabled?: boolean;
  switchClassName?: string;
  dense?: boolean;
  alone?: UsersAloneReason;
}

export function ToggleRowView({
  checked,
  onCheckedChange,
  label,
  description,
  disabled = false,
  switchClassName,
  dense = false,
  alone,
}: ToggleRowProps) {
  // The switch is a span with a role, which the label around it doesn't
  // name: it takes its name and description from the row's text.
  const labelId = useId();
  const descriptionId = useId();
  return (
    // A flow-root box contains the hover fill's negative margin, which would
    // otherwise beat the gap a space-y parent gives the row.
    <div
      className="flow-root"
      {...(alone === undefined ? {} : usersAlone(alone))}
    >
      <label
        className={cn(
          "-m-1 flex items-start gap-3 rounded-md p-1",
          // The hover fill gives doubutsu's stripes something to sit on.
          disabled ? "cursor-not-allowed" : "cursor-pointer hover:bg-accent/60",
        )}
      >
        <span className={cn("mt-0.5", disabled && "opacity-50")}>
          <Switch
            checked={checked}
            onCheckedChange={onCheckedChange}
            disabled={disabled}
            className={switchClassName}
            aria-labelledby={labelId}
            aria-describedby={description ? descriptionId : undefined}
          />
        </span>
        <div className="flex min-w-0 flex-col">
          <span
            id={labelId}
            className={cn(
              dense ? "text-xs" : "text-sm",
              disabled && "opacity-50",
            )}
          >
            {label}
          </span>
          {description && (
            <span
              id={descriptionId}
              className={cn(
                dense ? "text-2xs leading-snug" : "text-xs",
                "text-muted-foreground",
              )}
            >
              {description}
            </span>
          )}
        </div>
      </label>
    </div>
  );
}
