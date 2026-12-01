import type { ReactNode } from "react";
import { cn } from "../../lib/utils.ts";
import type { VillagerLine } from "../../lib/villagerVoice.ts";

export function VillagerSaysView({ line }: { line: VillagerLine }) {
  return (
    <>
      {line.lead}
      <span data-slot="villager-voice" className="text-muted-foreground">
        {line.tail}
      </span>
    </>
  );
}

// The tint keeps a near-white villager (Bianca, Rolf) an edge on a white or
// dark surface. On a colored surface it reads as a smudge, so `tint={false}`.
export function VillagerFaceView({
  face,
  tint = true,
  badge,
  className,
}: {
  face: string;
  tint?: boolean;
  badge?: ReactNode;
  className?: string;
}) {
  return (
    <span
      data-slot="villager-face"
      className={cn(
        "relative inline-flex shrink-0",
        tint && "rounded-full bg-emerald-500/15",
        className,
      )}
    >
      <img
        src={face}
        alt=""
        draggable={false}
        decoding="async"
        className={cn(
          "size-full object-contain select-none",
          tint && "rounded-full",
        )}
      />
      {badge}
    </span>
  );
}
