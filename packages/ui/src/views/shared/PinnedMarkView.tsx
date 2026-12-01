import { Pin } from "lucide-react";
import { SimpleTooltip } from "../../primitives/tooltip.tsx";

export function PinnedMarkView() {
  return (
    <SimpleTooltip tip="Pinned">
      <span className="inline-flex shrink-0">
        <Pin
          aria-label="Pinned"
          // Down a pixel to the lowercase name it follows rather than the
          // line's middle.
          className="size-2.5 translate-y-px rotate-45 text-muted-foreground/70"
        />
      </span>
    </SimpleTooltip>
  );
}
