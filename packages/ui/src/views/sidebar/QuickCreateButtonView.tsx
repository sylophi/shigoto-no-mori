import { Loader2, Plus } from "lucide-react";
import { cn } from "../../lib/utils.ts";
import type { MouseEvent } from "react";
import {
  PROJECT_ACTION_HOOKS,
  PROJECT_MENU_TRIGGER_CLASS,
} from "./sidebarChrome.ts";

export function QuickCreateButtonView({
  name,
  isHovered,
  deviceLabel,
  creating,
  onClick,
}: {
  name: string;
  isHovered: boolean;
  deviceLabel?: string;
  creating: boolean;
  onClick: (event: MouseEvent<HTMLButtonElement>) => void;
}) {
  const label = deviceLabel
    ? `Quick-create worktree in ${name} on ${deviceLabel}`
    : `Quick-create worktree in ${name}`;
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={creating}
      aria-label={label}
      {...PROJECT_ACTION_HOOKS}
      className={cn(
        PROJECT_MENU_TRIGGER_CLASS,
        "disabled:cursor-not-allowed disabled:opacity-100 aria-busy:opacity-100",
        // An invisible button under the focus ring is a dead end, so focus
        // shows it.
        isHovered ? "opacity-100" : "opacity-0 focus-visible:opacity-100",
      )}
      aria-busy={creating}
    >
      {creating ? (
        <Loader2 className="size-3.5 animate-spin" />
      ) : (
        <Plus className="size-3.5" />
      )}
    </button>
  );
}
