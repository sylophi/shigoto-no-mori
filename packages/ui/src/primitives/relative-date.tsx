import { SimpleTooltip } from "./tooltip.tsx";
import { useNow } from "../hooks/useNow.ts";
import { formatRelativeTime } from "../lib/relativeTime.ts";

// On a clock of its own, so the tick re-renders this alone.
export function RelativeDate({ date }: { date: string | number }) {
  const now = useNow();
  const value = new Date(date);
  return (
    <SimpleTooltip tip={value.toLocaleString()}>
      <span>{formatRelativeTime(value.getTime(), now)}</span>
    </SimpleTooltip>
  );
}
