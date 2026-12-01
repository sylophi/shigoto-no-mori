import { Download, RefreshCw, X } from "lucide-react";
import { Button } from "../../primitives/button.tsx";
import { ConfirmDestructiveButton } from "../../primitives/confirm-destructive-button.tsx";
import type { villagerDataView } from "./villagerDataView.ts";

// Removing asks twice: the data is a download from a community wiki, not a
// local link.
export function VillagerDataControlView({
  view,
  armed,
  removePending,
  disabled,
  onRemove,
  onAction,
}: {
  view: ReturnType<typeof villagerDataView>;
  armed: boolean;
  removePending: boolean;
  disabled: boolean;
  onRemove: () => void;
  onAction: () => void;
}) {
  const action = view.action === "remove" ? undefined : ACTIONS[view.action];

  return (
    <div className="flex shrink-0 flex-col items-end gap-1.5">
      <div className="flex items-center gap-x-3">
        {view.text && (
          <p className="max-w-80 text-right text-xs text-muted-foreground tabular-nums select-text">
            {view.text}
          </p>
        )}
        {action === undefined ? (
          <ConfirmDestructiveButton
            armed={armed}
            pending={removePending}
            pendingLabel="Removing…"
            idleLabel="Remove"
            disabled={disabled}
            onClick={onRemove}
          />
        ) : (
          <Button
            variant="outline"
            size="sm"
            disabled={disabled}
            onClick={onAction}
          >
            <action.Icon />
            {action.label}
          </Button>
        )}
      </div>
      {view.progress !== undefined && (
        <div
          role="progressbar"
          aria-label="Villager data download"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(view.progress * 100)}
          className="h-1 w-full overflow-hidden rounded-full bg-muted"
        >
          <div
            className="h-full rounded-full bg-primary transition-[width] duration-300 motion-reduce:transition-none"
            style={{ width: `${view.progress * 100}%` }}
          />
        </div>
      )}
    </div>
  );
}

const ACTIONS = {
  download: { Icon: Download, label: "Download" },
  retry: { Icon: RefreshCw, label: "Try again" },
  cancel: { Icon: X, label: "Cancel" },
} as const;
