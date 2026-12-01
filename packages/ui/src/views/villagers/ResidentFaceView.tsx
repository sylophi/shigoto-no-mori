import { VillagerFaceView } from "../shared/VillagerSaysView.tsx";
import { SimpleTooltip } from "../../primitives/tooltip.tsx";
import type { Resident } from "../../lib/villagerVoice.ts";
import { PartyFaceView } from "./BirthdayFaceView.tsx";

export function ResidentFaceView({
  resident,
  party,
}: {
  resident: Resident | null;
  party: boolean;
}) {
  if (resident === null || resident.face === null) return null;
  const { face, profile, rarity } = resident;
  const label = party
    ? `Happy birthday, ${profile.name}!`
    : `${profile.name} lives here`;
  return (
    <SimpleTooltip tip={label}>
      <span role="img" aria-label={label} className="shrink-0">
        {party ? (
          <PartyFaceView face={face} rarity={rarity} className="size-8" />
        ) : (
          <VillagerFaceView face={face} className="size-8" />
        )}
      </span>
    </SimpleTooltip>
  );
}
