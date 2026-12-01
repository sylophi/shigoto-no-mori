import type { ShigomoriConfig } from "./config.ts";

// For the keys that have one (the rest are genuinely unset). Types only, so
// the layout math in git/worktreeLayout.ts can import it.
export const PROJECT_CONFIG_DEFAULTS: Required<
  Pick<
    ShigomoriConfig,
    | "launchers"
    | "carryOver"
    | "useWorktreeInclude"
    | "worktreeLayout"
    | "showPrimaryInInbox"
  >
> = {
  launchers: [],
  carryOver: [],
  useWorktreeInclude: true,
  worktreeLayout: "managed-root",
  showPrimaryInInbox: false,
};
