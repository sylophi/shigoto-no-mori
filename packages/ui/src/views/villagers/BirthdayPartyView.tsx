import { stationeryFor } from "../../lib/villagers/stationery.ts";
import { useFaceColor } from "../../hooks/useFaceColor.ts";
import type { Resident } from "../../lib/villagerVoice.ts";
import { BalloonsView, BuntingView } from "./CelebrationView.tsx";
import { StationeryPrintView } from "./StationeryPrintView.tsx";
import { villagerInk } from "./VillagerDialogueView.tsx";

// The parent takes PARTY_HOST. The party clips itself, so the face's confetti
// can still fall past the header.
export const PARTY_HOST = "relative isolate";

export function BirthdayPartyView({ villager }: { villager: Resident }) {
  return (
    <div
      aria-hidden
      data-slot="villager-birthday"
      className="pointer-events-none absolute inset-0 -z-10 overflow-hidden"
    >
      {villager.rarity === "legendary" ? (
        <LegendaryTrimmings slug={villager.slug} />
      ) : villager.rarity === "rare" ? (
        <RareTrimmings face={villager.face} />
      ) : (
        <BuntingView />
      )}
    </div>
  );
}

function RareTrimmings({ face }: { face: string | null }) {
  const color = useFaceColor(face);
  return (
    <>
      <div
        style={villagerInk(color)}
        className="absolute inset-0 bg-(--villager-ink) [mask-image:linear-gradient(to_left,black,transparent_70%)] opacity-10"
      />
      <BuntingView color={color} />
    </>
  );
}

function LegendaryTrimmings({ slug }: { slug: string }) {
  const paper = stationeryFor(slug);
  return (
    <>
      <div className="absolute inset-0 [mask-image:linear-gradient(to_left,black_20%,transparent_65%)]">
        <StationeryPrintView paper={paper} className="opacity-25" />
      </div>
      <BalloonsView />
      <BuntingView count={30} />
    </>
  );
}
