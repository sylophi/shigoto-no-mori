import { type CSSProperties, type ReactNode, useState } from "react";
import { capitalized } from "@shigomori/contracts/words";
import { VillagerFaceView } from "../shared/VillagerSaysView.tsx";
import { cn } from "../../lib/utils.ts";
import {
  type MoveNews,
  movedWhere,
  type Speaker,
} from "../../lib/villagerVoice.ts";
import { MovingBoxView } from "./MovingBoxView.tsx";
import { NextArrowView } from "./NextArrowView.tsx";
import { TypedWordsView } from "./TypedWordsView.tsx";

export function villagerInk(color: string | null): CSSProperties {
  return {
    "--villager-ink": color ?? "var(--color-amber-600)",
  } as CSSProperties;
}
const DIALOGUE_BOX =
  "relative bg-[color-mix(in_oklab,var(--color-amber-300)_22%,var(--popover))] dark:bg-[color-mix(in_oklab,var(--color-amber-400)_9%,var(--popover))]";

export function NameplateView({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      data-slot="villager-nameplate"
      className={cn(
        "-rotate-3 rounded-[10px] bg-(--villager-ink) py-0.5 font-bold text-white",
        className,
      )}
    >
      {children}
    </span>
  );
}

export function DialogueFrameView({
  name,
  color,
  className,
  children,
}: {
  name: string;
  color: string | null;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      data-slot="villager-dialogue"
      style={villagerInk(color)}
      className={cn("relative max-w-full pt-3.5 font-sans", className)}
    >
      <NameplateView className="absolute top-0 left-6 z-10 px-3 text-sm">
        {name}
      </NameplateView>
      <div
        data-slot="villager-dialogue-box"
        className={cn(
          DIALOGUE_BOX,
          "flex gap-3 rounded-[28px_34px_30px_26px/26px_30px_34px_28px] px-4 pt-5 pb-4 text-popover-foreground shadow-md",
        )}
      >
        {children}
      </div>
    </div>
  );
}

export function VillagerDialogueView({
  news,
  speaker,
  words,
}: {
  news: MoveNews;
  speaker: Speaker;
  words: string;
}) {
  const [done, setDone] = useState(false);
  return (
    <DialogueFrameView
      name={speaker.profile.name}
      color={speaker.color}
      className="w-[var(--width)]"
    >
      {speaker.face && (
        <span className="relative size-11 shrink-0">
          <VillagerFaceView face={speaker.face} className="size-11" />
          {news.kind === "out" && (
            <MovingBoxView className="villager-pack absolute -bottom-2 left-1/2 w-10 -translate-x-1/2" />
          )}
        </span>
      )}
      <div className="min-w-0 flex-1 pr-3">
        <p className="text-[15px] leading-snug font-medium">
          <TypedWordsView words={words} onDone={() => setDone(true)} />
        </p>
        <MoveCaptionView news={news} ink="text-(--villager-ink)" />
      </div>
      <NextArrowView
        shown={done}
        className="absolute right-4 bottom-2.5 text-(--villager-ink)"
      />
    </DialogueFrameView>
  );
}

export function MoveCaptionView({
  news,
  ink,
}: {
  news: MoveNews;
  ink: string;
}) {
  return (
    <p className="mt-1.5 text-xs wrap-anywhere text-muted-foreground">
      {capitalized(movedWhere(news))}
      {news.detail?.branch && (
        <>
          , {news.detail.lead.toLowerCase()}{" "}
          <span className={cn("font-mono font-medium", ink)}>
            {news.detail.branch}
          </span>
          {news.detail.tail}
        </>
      )}
    </p>
  );
}
