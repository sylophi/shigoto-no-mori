import type { ReactNode } from "react";
import { Loader2, Power, PowerOff } from "lucide-react";
import { Button } from "../../../primitives/button.tsx";
import { SimpleTooltip } from "../../../primitives/tooltip.tsx";

export type ForwardAllMode = "start" | "stop";

const MODE_FACE: Record<ForwardAllMode, { icon: ReactNode; label: string }> = {
  start: { icon: <Power />, label: "Forward all" },
  stop: { icon: <PowerOff />, label: "Stop all" },
};

export function ForwardAllButtonView({
  modes,
  runningMode,
  startBlocker,
  waiting,
  onRun,
}: {
  modes: readonly ForwardAllMode[];
  runningMode: ForwardAllMode | null;
  startBlocker: string | undefined;
  waiting: boolean;
  onRun: (mode: ForwardAllMode) => void;
}) {
  return (
    <>
      {modes.map((mode) => {
        const running = runningMode === mode;
        const face = running
          ? {
              icon: <Loader2 className="animate-spin" />,
              label: mode === "start" ? "Forwarding…" : "Stopping…",
            }
          : MODE_FACE[mode];
        return (
          <SimpleTooltip
            key={mode}
            tip={
              mode === "start" && runningMode === null
                ? startBlocker
                : undefined
            }
          >
            <Button
              variant="ghost"
              size="sm"
              disabled={
                runningMode !== null ||
                waiting ||
                (mode === "start" && startBlocker !== undefined)
              }
              onClick={() => onRun(mode)}
            >
              {face.icon}
              {face.label}
            </Button>
          </SimpleTooltip>
        );
      })}
    </>
  );
}
