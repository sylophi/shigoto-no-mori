import type React from "react";
import { cn } from "../lib/utils.ts";
import { type StatusTone, TONE_PILL } from "./status-dot.tsx";
import type { WithoutTitle } from "./tooltip.tsx";

// A property of the thing a row names ("External"), not a status it is in.
export function RowTag({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "shrink-0 rounded-md bg-muted px-1.5 py-0.5 text-3xs font-medium tracking-wide text-muted-foreground uppercase",
        className,
      )}
    >
      {children}
    </span>
  );
}

// The rest of the props land on the span, so a SimpleTooltip can wrap it.
export function ToneTag({
  tone,
  className,
  ...props
}: WithoutTitle<React.ComponentProps<"span">> & { tone?: StatusTone }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-3xs font-medium",
        tone && TONE_PILL[tone],
        className,
      )}
      {...props}
    />
  );
}
