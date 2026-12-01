import { VillagerFaceView } from "../shared/VillagerSaysView.tsx";
import { cn } from "../../lib/utils.ts";
import type { VillagerRarity } from "../../lib/villagers/rarity.ts";
import { ConfettiView } from "./CelebrationView.tsx";

function PartyHat({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 14 18"
      className={cn("pointer-events-none", className)}
    >
      <path className="fill-rose-500" d="M7 3L13 17H1Z" />
      <path className="fill-amber-300" d="M4.9 8H9.1L10.3 10.8H3.7Z" />
      <path className="fill-amber-300" d="M3 12.6H11L12.2 15.4H1.8Z" />
      <circle className="fill-amber-400" cx="7" cy="2.6" r="2.2" />
    </svg>
  );
}

// Size it with `className` (a size-* utility): the hat follows.
export function BirthdayFaceView({
  face,
  className,
}: {
  face: string;
  className?: string;
}) {
  return (
    <span className={cn("relative inline-flex shrink-0", className)}>
      <VillagerFaceView face={face} className="size-full" />
      <PartyHat className="absolute -top-[38%] right-[-8%] h-[62%] rotate-[20deg]" />
    </span>
  );
}

export function PartyFaceView({
  face,
  rarity,
  className,
}: {
  face: string;
  rarity: VillagerRarity;
  className?: string;
}) {
  return (
    <span className="relative inline-flex shrink-0">
      <BirthdayFaceView face={face} className={className} />
      <ConfettiView burst={rarity === "legendary" ? 1.8 : 1} />
    </span>
  );
}
