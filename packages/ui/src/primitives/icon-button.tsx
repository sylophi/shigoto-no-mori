import type React from "react";
import { destructiveMark } from "../lib/usersAlone.ts";
import { cn } from "../lib/utils.ts";
import type { WithoutTitle } from "./tooltip.tsx";

const TONE_CLASS = {
  default: "hover:bg-accent hover:text-foreground",
  destructive: "hover:bg-destructive/10 hover:text-destructive",
};

const SIZE_CLASS = {
  default: "p-1",
  xs: "inline-flex size-5 shrink-0 items-center justify-center rounded-sm",
};

// The caller adds the row's group-hover.
const REVEAL_CLASS =
  "shrink-0 text-muted-foreground/50 opacity-0 transition-opacity focus-visible:opacity-100 phone:opacity-100";

// data-icon-button, not a data-slot, which a menu trigger rendering this
// would overwrite.
export function IconButton({
  tone = "default",
  size = "default",
  reveal = false,
  className,
  ...props
}: WithoutTitle<React.ComponentProps<"button">> & {
  tone?: keyof typeof TONE_CLASS;
  size?: keyof typeof SIZE_CLASS;
  reveal?: boolean;
}) {
  return (
    <button
      type="button"
      data-icon-button
      {...destructiveMark(tone)}
      className={cn(
        "rounded-md text-muted-foreground transition-colors disabled:cursor-not-allowed disabled:opacity-50 aria-pressed:bg-accent aria-pressed:text-accent-foreground",
        SIZE_CLASS[size],
        TONE_CLASS[tone],
        reveal && REVEAL_CLASS,
        className,
      )}
      {...props}
    />
  );
}
