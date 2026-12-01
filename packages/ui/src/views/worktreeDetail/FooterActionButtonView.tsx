import type { ReactNode } from "react";
import { warmOnRest } from "../../lib/pointerIntent.ts";
import { FooterVerbView } from "./FooterVerbView.tsx";

export function FooterActionButtonView({
  rank,
  icon,
  label,
  tip,
  disabledReason,
  expanded,
  onClick,
  warm,
}: {
  rank: number;
  icon: ReactNode;
  label: string;
  tip?: string;
  // Disables the button and becomes its tip.
  disabledReason?: string;
  expanded?: boolean;
  onClick: () => void;
  // Prefetches the page it opens once the pointer rests on it.
  warm?: () => void;
}) {
  return (
    <FooterVerbView
      rank={rank}
      icon={icon}
      label={label}
      type="button"
      variant="ghost"
      className="shrink-0 text-muted-foreground hover:text-foreground"
      tip={disabledReason ?? tip}
      disabled={disabledReason !== undefined}
      aria-expanded={expanded}
      onClick={onClick}
      {...warmOnRest(warm)}
    />
  );
}
