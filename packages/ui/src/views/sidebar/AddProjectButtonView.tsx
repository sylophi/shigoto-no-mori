import { FolderPlus } from "lucide-react";
import { Button } from "../../primitives/button.tsx";
import { PROJECT_ACTION_HOOKS, SIDEBAR_ICON_BUTTON } from "./sidebarChrome.ts";

// The button primitive, not just its classes: doubutsu restyles the row of
// create buttons by its data-slot/data-variant.
export function AddProjectButtonView({
  outline = false,
  keys,
  onClick,
}: {
  outline?: boolean;
  keys: string | undefined;
  onClick: () => void;
}) {
  const props = {
    type: "button",
    onClick,
    "aria-label": "Add project",
    "aria-keyshortcuts": keys,
  } as const;
  const icon = <FolderPlus className="size-3.5" />;
  return outline ? (
    <Button variant="outline" size="icon-sm" {...props}>
      {icon}
    </Button>
  ) : (
    <button
      className={SIDEBAR_ICON_BUTTON}
      {...PROJECT_ACTION_HOOKS}
      {...props}
    >
      {icon}
    </button>
  );
}
