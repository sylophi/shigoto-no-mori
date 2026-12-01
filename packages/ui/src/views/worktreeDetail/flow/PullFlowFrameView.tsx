import type { ReactNode } from "react";
import { Ban, Check, Loader2, X, type LucideIcon } from "lucide-react";
import { TONE_PILL } from "../../../primitives/status-dot.tsx";
import { StepRailView } from "./FlowChromeView.tsx";
import { DialogHeader } from "../../../primitives/dialog.tsx";
import type { FlowStage } from "./pullSteps.ts";

const STAGE_STEP: Record<FlowStage, number> = {
  review: 0,
  running: 1,
  failed: 1,
  cancelled: 1,
  done: 2,
};

const STAGE_LOOK: Record<
  Exclude<FlowStage, "review">,
  { tint: string; icon: LucideIcon; spin: boolean }
> = {
  running: { tint: TONE_PILL.sky, icon: Loader2, spin: true },
  failed: { tint: TONE_PILL.rose, icon: X, spin: false },
  cancelled: { tint: TONE_PILL.amber, icon: Ban, spin: false },
  done: { tint: TONE_PILL.emerald, icon: Check, spin: false },
};

export function stageStep(stage: FlowStage): number {
  return STAGE_STEP[stage];
}

export function PullFlowFrameView({
  stage,
  reviewIcon,
  title,
  elapsed,
  headline,
  steps,
  stepsLabel,
  onClose,
  children,
}: {
  stage: FlowStage;
  reviewIcon: LucideIcon;
  title: string;
  // In ms.
  elapsed: number;
  headline: ReactNode;
  steps: readonly string[];
  stepsLabel: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const look =
    stage === "review"
      ? {
          tint: "bg-accent text-accent-foreground",
          icon: reviewIcon,
          spin: false,
        }
      : STAGE_LOOK[stage];
  return (
    <>
      <DialogHeader
        tint={look.tint}
        icon={look.icon}
        spin={look.spin}
        title={title}
        elapsed={
          stage === "review"
            ? undefined
            : {
                ms: elapsed,
                label: stage === "running" ? "elapsed" : "total",
              }
        }
        onClose={onClose}
      >
        {headline}
      </DialogHeader>
      <StepRailView
        current={STAGE_STEP[stage]}
        steps={steps}
        label={stepsLabel}
      />
      {children}
    </>
  );
}
