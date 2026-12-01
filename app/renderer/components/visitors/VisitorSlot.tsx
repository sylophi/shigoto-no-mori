import { useSeen } from "@/hooks/ui/useSeen";
import { useVillagerFace } from "@/hooks/villagers/useVillagers";
import type { AlbumEntry } from "@shigomori/ui/lib/villagers/visitors.ts";
import { VisitorSlotView } from "@shigomori/ui/views/visitors/VisitorStickerView.tsx";

export function VisitorSlot({
  entry,
  index,
  bestFriend,
}: {
  entry: AlbumEntry;
  index: number;
  bestFriend: boolean;
}) {
  const [ref, seen] = useSeen<HTMLDivElement>();
  const face = useVillagerFace(seen ? entry.slug : null);
  return (
    <VisitorSlotView
      entry={entry}
      index={index}
      bestFriend={bestFriend}
      face={face}
      slotRef={ref}
    />
  );
}
