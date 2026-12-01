import type React from "react";
import { SimpleTooltip, type WithoutTitle } from "./tooltip.tsx";
import { cn } from "../lib/utils.ts";

// Each tone but slate is a raw color family doubutsu.css remaps. A new
// tone needs its remap there too.
export type Tone =
  | "emerald"
  | "rose"
  | "amber"
  | "sky"
  | "violet"
  | "indigo"
  | "slate";

export type StatusTone = Exclude<Tone, "violet" | "indigo">;

export const TONE_BG: Record<Tone, string> = {
  emerald: "bg-emerald-500",
  rose: "bg-rose-500",
  amber: "bg-amber-500",
  sky: "bg-sky-500",
  violet: "bg-violet-500",
  indigo: "bg-indigo-500",
  slate: "bg-muted-foreground",
};

// A step darker than a mark in light and lighter in dark, so text reads.
export const TONE_TEXT: Record<StatusTone, string> = {
  emerald: "text-emerald-600 dark:text-emerald-400",
  rose: "text-rose-600 dark:text-rose-400",
  amber: "text-amber-600 dark:text-amber-400",
  sky: "text-sky-600 dark:text-sky-400",
  slate: "text-muted-foreground",
};

export const TONE_MARK: Record<Tone, string> = {
  emerald: "text-emerald-500",
  rose: "text-rose-500",
  amber: "text-amber-500",
  sky: "text-sky-500",
  violet: "text-violet-500",
  indigo: "text-indigo-500",
  slate: "text-muted-foreground",
};

export const TONE_FILL: Record<Tone, string> = {
  emerald: "bg-emerald-500/10",
  rose: "bg-rose-500/10",
  amber: "bg-amber-500/10",
  sky: "bg-sky-500/10",
  violet: "bg-violet-500/10",
  indigo: "bg-indigo-500/10",
  slate: "bg-muted",
};

export const TONE_PILL: Record<StatusTone, string> = {
  emerald: `${TONE_FILL.emerald} ${TONE_TEXT.emerald}`,
  rose: `${TONE_FILL.rose} ${TONE_TEXT.rose}`,
  amber: `${TONE_FILL.amber} ${TONE_TEXT.amber}`,
  sky: `${TONE_FILL.sky} ${TONE_TEXT.sky}`,
  slate: `${TONE_FILL.slate} ${TONE_TEXT.slate}`,
};

// The rest of the props land on the root span, so a SimpleTooltip can
// wrap the dot directly.
export function StatusDot({
  tone,
  label,
  pulse = false,
  className,
  ...props
}: WithoutTitle<React.ComponentProps<"span">> & {
  tone: Tone;
  label?: React.ReactNode;
  // For a state that is live right now rather than merely recorded.
  pulse?: boolean;
}) {
  return (
    <span
      className={cn("inline-flex items-center gap-1.5 text-sm", className)}
      {...props}
    >
      <span className="relative flex size-1.5 shrink-0">
        {pulse && (
          <span
            className={cn(
              "absolute -inset-1 animate-pulse rounded-full opacity-25",
              TONE_BG[tone],
            )}
          />
        )}
        <span className={cn("relative size-1.5 rounded-full", TONE_BG[tone])} />
      </span>
      {label}
    </span>
  );
}

// The mark for an update this window could install.
export function UpdateMark({
  version,
  className,
}: {
  version?: string;
  className?: string;
}) {
  const label =
    version === undefined
      ? "Update available"
      : `Update to v${version} available`;
  return (
    <SimpleTooltip tip={label}>
      <StatusDot
        tone="sky"
        className={className}
        label={<span className="sr-only">{label}</span>}
      />
    </SimpleTooltip>
  );
}
