import { ChevronDown, type LucideIcon } from "lucide-react";
import { cn } from "../../lib/utils.ts";
import { SimpleTooltip } from "../../primitives/tooltip.tsx";

interface FoldHeaderProps {
  label: string;
  count: number;
  expanded: boolean;
  onToggle: () => void;
  Icon?: LucideIcon;
}

export function FoldHeaderView({
  label,
  count,
  expanded,
  onToggle,
  Icon,
}: FoldHeaderProps) {
  const text = expanded ? label : `${label} (${count})`;
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={expanded}
      className="mt-2 flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground"
    >
      {Icon && <Icon aria-hidden className="size-3 shrink-0" />}
      <SimpleTooltip whenTruncated tip={text}>
        <span className="min-w-0 truncate text-2xs font-medium">{text}</span>
      </SimpleTooltip>
      <span aria-hidden className="h-px flex-1 bg-border" />
      <ChevronDown
        aria-hidden
        className={cn(
          "size-3 shrink-0 transition-transform",
          !expanded && "-rotate-90",
        )}
      />
    </button>
  );
}
