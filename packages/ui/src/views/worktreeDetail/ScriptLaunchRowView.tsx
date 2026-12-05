import { KEYS } from "../../lib/keys.ts";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { Play, Square } from "lucide-react";
import { Button } from "../../primitives/button.tsx";
import { SimpleTooltip } from "../../primitives/tooltip.tsx";

// Matches gap-2 on the visible row and hidden measurer.
const GAP_PX = 8;

// Unpinned, the row holds the scripts that fit on one line, measured off
// hidden copies of every pill.
export function ScriptLaunchRowView({
  pinned,
  scripts,
}: {
  pinned: boolean;
  scripts: readonly { name: string; button: ReactNode }[];
}) {
  const rowRef = useRef<HTMLDivElement>(null);
  const measurerRef = useRef<HTMLDivElement>(null);
  const [fitCount, setFitCount] = useState(scripts.length);
  const namesKey = scripts.map((script) => script.name).join("\n");

  // Observe the measurer too so webfont swaps trigger a re-measure.
  useLayoutEffect(() => {
    const row = rowRef.current;
    const measurer = measurerRef.current;
    if (!row || !measurer) return;
    const check = () =>
      setFitCount(
        countThatFit(
          Array.from(
            measurer.children,
            (child) => child.getBoundingClientRect().width,
          ),
          row.getBoundingClientRect().width,
        ),
      );
    check();
    const observer = new ResizeObserver(check);
    observer.observe(row);
    observer.observe(measurer);
    return () => observer.disconnect();
  }, [namesKey, pinned]);

  if (pinned) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        {scripts.map((script) => script.button)}
      </div>
    );
  }
  return (
    <div ref={rowRef} className="relative flex items-center gap-2">
      {scripts.slice(0, fitCount).map((script) => script.button)}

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
          {scripts.map((script) => (
            <ScriptPillView key={script.name} name={script.name} busy={false} />
          ))}
        </div>
      </div>
    </div>
  );
}

function countThatFit(widths: number[], available: number): number {
  let used = 0;
  let count = 0;
  for (const width of widths) {
    const next = used + (count > 0 ? GAP_PX : 0) + width;
    // Allow sub-pixel rounding slack.
    if (next > available + 0.5) break;
    used = next;
    count += 1;
  }
  return count;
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
