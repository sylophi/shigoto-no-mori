import { PawPrint } from "lucide-react";
import { SimpleTooltip } from "../../primitives/tooltip.tsx";
import { cn } from "../../lib/utils.ts";

export function TerrierPawView({ className }: { className?: string }) {
  return (
    <SimpleTooltip tip="Registered via terrier">
      <span className="inline-flex shrink-0">
        <PawPrint
          aria-label="Registered via terrier"
          className={cn("text-muted-foreground/70", className)}
        />
      </span>
    </SimpleTooltip>
  );
}
