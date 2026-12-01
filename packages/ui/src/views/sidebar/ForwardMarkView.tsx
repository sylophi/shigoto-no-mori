import { Cable } from "lucide-react";
import { TONE_TEXT } from "../../primitives/status-dot.tsx";
import { SimpleTooltip } from "../../primitives/tooltip.tsx";
import { cn } from "../../lib/utils.ts";

export function ForwardMarkView({ tip }: { tip: string }) {
  return (
    <SimpleTooltip tip={tip}>
      <Cable
        aria-label={tip}
        className={cn("size-3 shrink-0", TONE_TEXT.emerald)}
      />
    </SimpleTooltip>
  );
}
