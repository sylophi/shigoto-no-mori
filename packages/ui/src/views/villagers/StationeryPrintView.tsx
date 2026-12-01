import { cn } from "../../lib/utils.ts";
import { printStyle, type Stationery } from "../../lib/villagers/stationery.ts";

// The holder is positioned and clips it.
export function StationeryPrintView({
  paper,
  still = false,
  className,
}: {
  paper: Stationery;
  still?: boolean;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      style={printStyle(paper)}
      className={cn(
        "absolute right-0 bottom-0",
        !still && "villager-paper-drift",
        paper.color,
        className,
      )}
    />
  );
}
