import type { Worktree } from "@shigomori/contracts/schemas";
import { isBirthdayOn } from "@shigomori/ui/lib/villagers/birthdays.ts";
import { useToday } from "@shigomori/ui/hooks/useToday.ts";
import { residentOf, type Resident } from "@shigomori/ui/lib/villagerVoice.ts";
import { useVillagerFace, useVillagerProfiles } from "./useVillagers";

// Re-renders at midnight, so a window left open all night shows the right
// day's party.
export function useResident(
  worktree: Pick<Worktree, "name" | "isPrimary">,
): Resident | null {
  const profiles = useVillagerProfiles();
  const today = useToday();
  const speaker =
    profiles === undefined ? null : residentOf(worktree, profiles);
  const birthday =
    speaker !== null && isBirthdayOn(speaker.profile.birthday, today);
  const face = useVillagerFace(speaker?.slug ?? null);
  return speaker === null ? null : { ...speaker, face, birthday };
}
