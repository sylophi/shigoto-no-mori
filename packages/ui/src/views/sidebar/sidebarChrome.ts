// Not the button primitive: chrome sized to the sidebar's 12px rhythm.
export const SIDEBAR_ICON_BUTTON =
  "rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground aria-expanded:bg-accent aria-expanded:text-foreground";

export const SIDEBAR_FOOTER_BAR =
  "flex items-center gap-1 border-t border-border px-2 py-1.5";

// The row sets the opacity on hover. Always shown on a phone, which has no
// hover.
export const PROJECT_MENU_TRIGGER_CLASS =
  "rounded-md p-1 text-muted-foreground transition-opacity hover:bg-accent hover:text-foreground aria-expanded:opacity-100 phone:opacity-100";

// Phone hooks (phone.css): side by side these need a real touch size, not just
// a hit area. They style nothing on the desktop.
export const PROJECT_ACTION_HOOKS = {
  "data-icon-button": true,
  "data-size": "icon-sm",
} as const;

export const ARRIVE_FROM = {
  left: "animate-in duration-150 fade-in-0 slide-in-from-left-2 motion-reduce:animate-none",
  right:
    "animate-in duration-150 fade-in-0 slide-in-from-right-2 motion-reduce:animate-none",
} as const;
