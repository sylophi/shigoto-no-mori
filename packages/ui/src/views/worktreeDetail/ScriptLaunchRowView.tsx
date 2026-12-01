import { KEYS } from "../../lib/keys.ts";
import type { ReactNode, Ref } from "react";
import { Play, Square } from "lucide-react";
import { Button } from "../../primitives/button.tsx";
import { SimpleTooltip } from "../../primitives/tooltip.tsx";

export function ScriptLaunchRowView({
  pinned,
  buttons,
  rowRef,
  measurerRef,
  names,
}: {
  pinned: boolean;
  buttons: ReactNode;
  rowRef?: Ref<HTMLDivElement>;
  measurerRef?: Ref<HTMLDivElement>;
  names?: readonly string[];
}) {
  if (pinned || names === undefined) {
    return <div className="flex flex-wrap items-center gap-2">{buttons}</div>;
  }
  return (
    <div ref={rowRef} className="relative flex items-center gap-2">
      {buttons}

      {/* inert, since pointer-events-none alone leaves the copies focusable.
          The wrapper clips, else the nowrap copy widens the scroll pane. The
          inner div stays w-max so pill width changes still re-measure. */}
      <div
        aria-hidden
        inert
        className="pointer-events-none invisible absolute inset-x-0 top-0 overflow-hidden"
      >
        <div
          ref={measurerRef}
          className="flex w-max items-center gap-2 whitespace-nowrap"
        >
          {names.map((name) => (
            <ScriptPillView key={name} name={name} busy={false} />
          ))}
        </div>
      </div>
    </div>
  );
}

export function ScriptLaunchButtonView({
  name,
  command,
  busy,
  cancelling,
  disabledReason,
  onClick,
}: {
  name: string;
  command: string;
  busy: boolean;
  cancelling: boolean;
  disabledReason: string | undefined;
  onClick: (event: React.MouseEvent) => void;
}) {
  return (
    <SimpleTooltip
      tip={disabledReason ?? `${command}\n${KEYS.modClick} to view output`}
    >
      <ScriptPillView
        name={name}
        busy={busy}
        disabled={cancelling || disabledReason !== undefined}
        onClick={onClick}
        aria-label={busy ? `Stop ${name}` : `Run ${name}`}
      />
    </SimpleTooltip>
  );
}

// Shared by the row and the measurer. Both icons are one size, so a running
// script keeps the width it was measured at.
function ScriptPillView({
  name,
  busy,
  ...props
}: {
  name: string;
  busy: boolean;
} & React.ComponentProps<typeof Button>) {
  // Pill height tracks the launcher row, but the glyph and label are the
  // Scripts section's: at the launcher's weight scripts read overstated.
  return (
    <Button variant="outline" size="sm" {...props}>
      {busy ? (
        <Square aria-hidden className="size-3 text-destructive" />
      ) : (
        <Play aria-hidden className="size-3 text-muted-foreground" />
      )}
      <span className="font-mono text-xs">{name}</span>
    </Button>
  );
}
