import type { MouseEvent } from "react";

export const ITEM_CLASS =
  "flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-sm aria-selected:bg-accent aria-selected:text-accent-foreground";

export const INPUT_CLASS =
  "min-w-0 flex-1 bg-transparent py-1 text-sm outline-none placeholder:text-muted-foreground";
export const EMPTY_CLASS = "p-3 text-center text-xs text-muted-foreground";
export const HEADING_CLASS =
  "px-2 pt-2 pb-1 text-2xs font-medium text-muted-foreground";

export const MODAL_COMMAND_CLASS = "flex min-h-0 flex-col";

// A click on a row must keep focus in the input, or the next ↩ lands on
// the list and selects its highlighted row instead.
export const keepFocusInInput = (e: MouseEvent) => e.preventDefault();
