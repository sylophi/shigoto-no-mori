import type { ReactNode } from "react";
import {
  type ExternalToast,
  type ToastClassnames,
  Toaster,
  toast,
} from "sonner";
import { VillagerSaysView } from "@shigomori/ui/views/shared/VillagerSaysView.tsx";
import { cn } from "@shigomori/ui/lib/utils.ts";
import {
  MOVE_TOAST_MS,
  type MoveNews,
  type Speaker,
  villagerLine,
} from "@shigomori/ui/lib/villagerVoice.ts";
import { NextArrowView } from "@shigomori/ui/views/villagers/NextArrowView.tsx";
import { VillagerDialogueView } from "@shigomori/ui/views/villagers/VillagerDialogueView.tsx";
import {
  MoveDetailView,
  MovingBoxBadgeView,
  SuccessBadgeView,
  TickingTitleView,
  ToastFacesView,
  VillageToasterView,
} from "@shigomori/ui/views/villagers/VillageToastsView.tsx";
import { VillagerLetterView } from "@shigomori/ui/views/villagers/VillagerLetterView.tsx";

const VILLAGE_TOASTER = "village";

export function VillageToaster({
  classNames,
  corner,
}: {
  classNames: ToastClassnames;
  corner: "left" | "right";
}) {
  return (
    <VillageToasterView onDismiss={dismissCard}>
      <Toaster
        id={VILLAGE_TOASTER}
        containerAriaLabel="Village news"
        hotkey={["altKey", "shiftKey", "KeyT"]}
        position={`top-${corner}`}
        // Below the title-bar drag strip, which would swallow clicks on its top
        // edge.
        offset={{ top: 40, [corner]: 16 }}
        toastOptions={{
          className: "cursor-pointer",
          classNames: {
            ...classNames,
            title: cn(classNames.title, "!select-none"),
            description: cn(classNames.description, "!select-none"),
          },
        }}
      />
    </VillageToasterView>
  );
}

function dismissCard(target: EventTarget): void {
  if (!(target instanceof Element)) return;
  const card = target.closest("[data-sonner-toast]");
  const id = card?.getAttribute("data-testid");
  if (id) toast.dismiss(id);
}

export function toastVillagerSuccess(
  speaker: Speaker | undefined,
  message: string,
  options?: ExternalToast,
): void {
  if (speaker === undefined) {
    toast.success(message, options);
    return;
  }
  const line = villagerLine(speaker, message);
  const faces = faceOptions([speaker]);
  toast.success(line === null ? message : <VillagerSaysView line={line} />, {
    ...options,
    ...faces,
    classNames: { ...options?.classNames, ...faces.classNames },
  });
}

export function toastVillagerMove(
  news: MoveNews,
  id: string,
  { joined, onClose }: { joined?: ReadonlySet<string>; onClose: () => void },
): void {
  const lane = {
    id,
    toasterId: VILLAGE_TOASTER,
    testId: id,
    // Sonner only resets a toast's timer when duration changes, so bump by 1 ms
    // per worktree.
    duration: MOVE_TOAST_MS[news.rarity] + news.worktreeIds.length,
    onDismiss: onClose,
    onAutoClose: onClose,
  };
  const [speaker] = news.speakers;
  if (news.words !== null) {
    const words = news.words;
    const Moment =
      speaker.rarity === "legendary"
        ? VillagerLetterView
        : VillagerDialogueView;
    toast.custom(
      () => <Moment news={news} speaker={speaker} words={words} />,
      lane,
    );
    return;
  }
  const title =
    news.line === null ? news.title : <VillagerSaysView line={news.line} />;
  toast.success(
    !joined?.size ? (
      title
    ) : (
      <TickingTitleView key={news.title}>{title}</TickingTitleView>
    ),
    {
      ...lane,
      ...faceOptions(
        news.speakers,
        news.kind === "out" ? <MovingBoxBadgeView /> : <SuccessBadgeView />,
        joined,
      ),
      action: (
        <NextArrowView className="mb-0.5 ml-auto self-end text-muted-foreground" />
      ),
      description: news.detail && <MoveDetailView detail={news.detail} />,
    },
  );
}

function faceOptions(
  speakers: readonly Speaker[],
  badge: ReactNode = <SuccessBadgeView />,
  joined: ReadonlySet<string> = new Set(),
): ExternalToast {
  const faces = speakers
    .filter((speaker): speaker is Speaker & { face: string } =>
      Boolean(speaker.face),
    )
    .slice(-3);
  if (faces.length === 0) return {};
  return {
    icon: <ToastFacesView faces={faces} badge={badge} joined={joined} />,
    // Override sonner's default 16px icon box so overlapping faces fit.
    classNames: { icon: "!h-8 !w-auto !self-start" },
  };
}
