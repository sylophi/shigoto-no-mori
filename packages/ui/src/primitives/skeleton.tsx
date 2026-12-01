import type { ComponentProps } from "react";
import { cn } from "../lib/utils.ts";

// Hidden for 200ms so a read that answers sooner never flashes it.
export const SHOWS_LATE =
  "transition-opacity delay-200 duration-150 starting:opacity-0 motion-reduce:duration-0";

export function Skeleton({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="skeleton"
      className={cn("animate-pulse rounded-md bg-muted", SHOWS_LATE, className)}
      {...props}
    />
  );
}
