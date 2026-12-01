import { RefreshCw } from "lucide-react";
import { IconButton } from "../../primitives/icon-button.tsx";
import { SimpleTooltip } from "../../primitives/tooltip.tsx";
import { cn } from "../../lib/utils.ts";

// A click also re-asks GitHub for the PR: checks finishing there reach no
// refetch. Always there, so nothing beside it moves when it starts or stops.
export function WorktreeActivityIndicatorView({
  tip,
  spinning,
  onRefresh,
}: {
  tip: string | null;
  spinning: boolean;
  onRefresh: () => void;
}) {
  return (
    <SimpleTooltip tip={tip}>
      <IconButton
        onClick={onRefresh}
        aria-label={tip ?? "Refresh"}
        className="-my-1 text-muted-foreground/70"
      >
        <RefreshCw
          aria-hidden
          className={cn("size-3.5", spinning && "animate-spin")}
        />
      </IconButton>
    </SimpleTooltip>
  );
}
