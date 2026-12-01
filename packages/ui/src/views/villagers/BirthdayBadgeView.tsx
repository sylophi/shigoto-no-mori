import { Cake } from "lucide-react";
import { SimpleTooltip } from "../../primitives/tooltip.tsx";
import type { Resident } from "../../lib/villagerVoice.ts";
import { BirthdayFaceView } from "./BirthdayFaceView.tsx";

export function BirthdayBadgeView({ resident }: { resident: Resident | null }) {
  if (!resident?.birthday) return null;
  const tip = `${resident.profile.name}'s birthday today`;
  return (
    <SimpleTooltip
      tip={
        <span className="flex items-center gap-2">
          {resident.face && (
            <BirthdayFaceView face={resident.face} className="mt-1 size-6" />
          )}
          {tip}
        </span>
      }
    >
      <Cake
        role="img"
        aria-label={tip}
        className="size-3 shrink-0 text-amber-500"
      />
    </SimpleTooltip>
  );
}
