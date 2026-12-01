import type { ComponentProps } from "react";
import { cn } from "../lib/utils.ts";
import type { WithoutTitle } from "./tooltip.tsx";

const CHIP_CLASS =
  "inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs ring-1 ring-border ring-inset";

export function Chip({
  className,
  ...props
}: WithoutTitle<ComponentProps<"span">>) {
  return (
    <span data-slot="chip" className={cn(CHIP_CLASS, className)} {...props} />
  );
}

export function ChipButton({
  className,
  type = "button",
  ...props
}: WithoutTitle<ComponentProps<"button">>) {
  return (
    <button
      data-slot="chip"
      type={type}
      className={cn(
        CHIP_CLASS,
        "text-muted-foreground/80 transition-colors hover:bg-accent hover:text-foreground",
        className,
      )}
      {...props}
    />
  );
}
