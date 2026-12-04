// Live has no tab, so a phone reaches it only by its URL. A page that
// isn't a tab's lights the forest tab the layout preference names.
import {
  Inbox,
  MonitorSmartphone,
  Settings as SettingsIcon,
  TreeDeciduous,
  type LucideIcon,
} from "lucide-react";
import type { SidebarView } from "@shigomori/contracts/schemas";
import { cn } from "../lib/utils.ts";

// The forest tabs share one route, told apart by its view param.
export type Tab = {
  label: string;
  icon: LucideIcon;
  pathname: string;
  to:
    | { to: "/forest/$view"; params: { view: SidebarView } }
    | { to: "/account" | "/settings" };
};

const forestTab = (
  view: SidebarView,
  label: string,
  icon: LucideIcon,
): Tab => ({
  label,
  icon,
  pathname: `/forest/${view}`,
  to: { to: "/forest/$view", params: { view } },
});

const TABS: readonly [Tab, ...Tab[]] = [
  forestTab("inbox", "Inbox", Inbox),
  forestTab("projects", "Projects", TreeDeciduous),
  {
    label: "Devices",
    icon: MonitorSmartphone,
    pathname: "/account",
    to: { to: "/account" },
  },
  {
    label: "Settings",
    icon: SettingsIcon,
    pathname: "/settings",
    to: { to: "/settings" },
  },
];

export function forestTabFor(view: SidebarView): Tab {
  return TABS.find((tab) => tab.pathname === `/forest/${view}`) ?? TABS[0];
}

export function isTabRoute(pathname: string): boolean {
  return pathname === "/" || TABS.some((tab) => tab.pathname === pathname);
}

export function PhoneTabBarView({
  pathname,
  view,
  updateReady,
  onNavigate,
}: {
  pathname: string;
  view: SidebarView;
  // The Settings tab stands for the sidebar's Settings icon and its update
  // dot.
  updateReady: boolean;
  onNavigate: (to: Tab["to"]) => void;
}) {
  const active =
    TABS.find((tab) => tab.pathname === pathname)?.pathname ??
    forestTabFor(view).pathname;
  return (
    <nav
      aria-label="Primary"
      data-slot="phone-tab-bar"
      // The bottom inset keeps the tabs above the home indicator on a
      // notched phone (viewport-fit=cover in the page's meta).
      className="flex shrink-0 items-stretch border-t border-border bg-card px-2 pb-[env(safe-area-inset-bottom)]"
    >
      {TABS.map(({ label, icon: Icon, pathname: tabPath, to }) => {
        const isCurrent = tabPath === active;
        return (
          <button
            key={tabPath}
            type="button"
            data-slot="phone-tab"
            onClick={() => onNavigate(to)}
            aria-current={isCurrent ? "page" : undefined}
            className={cn(
              "group/tab flex min-w-0 flex-1 flex-col items-center gap-1 pt-2 pb-1.5 text-2xs font-medium transition-colors",
              isCurrent
                ? "text-foreground"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <span
              data-slot="phone-tab-pill"
              className={cn(
                "relative flex h-8 w-16 items-center justify-center rounded-full transition-[background-color,color,transform]",
                isCurrent
                  ? "bg-accent text-accent-foreground"
                  : "group-hover/tab:bg-accent/60",
              )}
            >
              <Icon aria-hidden className="size-5" />
              {tabPath === "/settings" && updateReady && (
                <span
                  aria-hidden
                  className="pointer-events-none absolute top-1 right-4.5 size-1.5 rounded-full bg-sky-500"
                />
              )}
            </span>
            {label}
            {tabPath === "/settings" && updateReady && (
              <span className="sr-only">(update available)</span>
            )}
          </button>
        );
      })}
    </nav>
  );
}
