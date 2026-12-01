// The sidebar's footer (SidebarFooter binds it): what both views share,
// the layout toggle and the app-level actions. Anything that only
// answers a question the project tree asks lives in the toolbar, above
// the tree. While arranging, the bar holds only the way out of it.
import type { ReactNode } from "react";
import {
  CircleQuestionMark,
  Inbox,
  LayoutGrid,
  ListTree,
  MonitorSmartphone,
  Radio,
  Settings as SettingsIcon,
} from "lucide-react";
import type { SidebarView } from "@shigomori/contracts/schemas";
import { listed } from "@shigomori/contracts/words";
import { harnessLabel } from "@shigomori/contracts/harnesses";
import {
  GUIDE_QUESTION,
  type GuideChoices,
  type GuideStart,
} from "@shigomori/contracts/modules/guide";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "../../primitives/dropdown-menu.tsx";
import { AppIconView } from "../shared/LauncherIconView.tsx";
import {
  SegmentedControl,
  type SegmentedOption,
} from "../../primitives/segmented-control.tsx";
import { StatusDot, TONE_BG, type Tone } from "../../primitives/status-dot.tsx";
import { SimpleTooltip } from "../../primitives/tooltip.tsx";
import { cn } from "../../lib/utils.ts";
import { SIDEBAR_FOOTER_BAR, SIDEBAR_ICON_BUTTON } from "./sidebarChrome.ts";

export function SidebarFooterView({
  onDoneArranging,
  toggle,
  actions,
}: {
  // Set while arranging the projects.
  onDoneArranging?: () => void;
  // The view toggle (SidebarViewToggleView) and the page-nav cluster
  // (SidebarNavActionsView).
  toggle: ReactNode;
  actions: ReactNode;
}) {
  if (onDoneArranging) {
    return (
      <div className={cn(SIDEBAR_FOOTER_BAR, "justify-end")}>
        <button
          type="button"
          onClick={onDoneArranging}
          className="rounded-md px-2 py-1 text-2xs font-semibold tracking-wide text-foreground uppercase transition-colors hover:bg-accent"
        >
          Done arranging
        </button>
      </div>
    );
  }
  return (
    <div className={SIDEBAR_FOOTER_BAR}>
      {toggle}
      <div className="flex-1" />
      {actions}
    </div>
  );
}

const VIEW_OPTIONS = [
  {
    value: "inbox",
    label: <Inbox aria-hidden className="size-3.5" />,
    ariaLabel: "Inbox",
  },
  {
    value: "projects",
    label: <ListTree aria-hidden className="size-3.5" />,
    ariaLabel: "Projects",
  },
] as const satisfies ReadonlyArray<SegmentedOption<SidebarView>>;

// The inbox / projects flip. Both shells' footers carry it. The phone
// layout has the two views as tabs instead. aria-keyshortcuts gives
// assistive tech the keys that flip it (the keymap's, Tab).
export function SidebarViewToggleView({
  view,
  onChange,
  keys,
}: {
  view: SidebarView;
  onChange: (view: SidebarView) => void;
  keys: string;
}) {
  return (
    <SegmentedControl<SidebarView>
      value={view}
      onChange={onChange}
      options={VIEW_OPTIONS}
      aria-label="Sidebar layout"
      aria-keyshortcuts={keys}
      optionClassName="px-1.5 py-1"
    />
  );
}

export interface LiveActivityMark {
  tone: Tone;
  label: string;
}

// The footer's page-nav cluster (Live, Projects, Settings). Projects is
// the home page's grid, where a fresh window opens, and the footer is
// the one bar both sidebar views show. Devices and tidying are sections
// of Settings. A hostless client's home is the Devices page, so its
// Devices button stands where Projects would: always there, since
// unconfigured or signed out the page itself explains the state.
// Live wears a dot per kind of thing live, stacked, and its tip opens
// at once to name them. Settings wears a dot while any device holds an
// update this window could install.
export function SidebarNavActionsView({
  hasLocalHost,
  pathname,
  live,
  updateReady,
  onNavigate,
}: {
  hasLocalHost: boolean;
  // The page on screen, whose button lights.
  pathname: string;
  live: readonly LiveActivityMark[];
  updateReady: boolean;
  onNavigate: (to: "/live" | "/" | "/account" | "/settings") => void;
}) {
  const button = (to: Parameters<typeof onNavigate>[0]) => ({
    active: pathname === to,
    onClick: () => onNavigate(to),
  });
  const liveLabel =
    live.length > 0
      ? `Live (${listed(live.map((item) => item.label))})`
      : "Live";
  const liveTip =
    live.length > 0 ? (
      <span className="flex flex-col gap-0.5">
        {live.map((item) => (
          <StatusDot
            key={item.label}
            tone={item.tone}
            label={item.label}
            className="text-xs"
          />
        ))}
      </span>
    ) : undefined;
  return (
    <>
      <NavIconButton {...button("/live")} label={liveLabel} tip={liveTip}>
        <Radio className="size-3.5" />
        {live.length > 0 && (
          <span
            aria-hidden
            className={cn(
              "pointer-events-none absolute flex items-center",
              live.length > 1
                ? "top-0.5 right-0.5 -space-x-0.75"
                : "top-1 right-1",
            )}
          >
            {live.map((item, index) => (
              <span
                key={item.label}
                data-slot="live-dot"
                className={cn(
                  "size-1.5 rounded-full ring-(--cutout) [--cutout:var(--dot-cutout,var(--background))] group-hover:[--cutout:var(--accent)] group-aria-[current=page]:[--cutout:var(--accent)]",
                  TONE_BG[item.tone],
                  live.length > 1 ? "ring-1" : "ring-2",
                )}
                style={{ zIndex: live.length - index }}
              />
            ))}
          </span>
        )}
      </NavIconButton>
      {hasLocalHost ? (
        <NavIconButton {...button("/")} label="Projects">
          <LayoutGrid className="size-3.5" />
        </NavIconButton>
      ) : (
        <NavIconButton {...button("/account")} label="Devices">
          <MonitorSmartphone className="size-3.5" />
        </NavIconButton>
      )}
      <NavIconButton
        {...button("/settings")}
        label={updateReady ? "Settings (update available)" : "Settings"}
      >
        <SettingsIcon className="size-3.5" />
        {updateReady && (
          <span
            aria-hidden
            className="pointer-events-none absolute top-1 right-1 size-1.5 rounded-full bg-sky-500 ring-2 ring-background"
          />
        )}
      </NavIconButton>
    </>
  );
}

// The guide's menu, opening up from the footer: what the guide is for,
// and an item for each agent installed here.
export function SidebarGuideMenuView({
  choices,
  onPick,
}: {
  choices: GuideChoices;
  onPick: (start: GuideStart) => void;
}) {
  return (
    <DropdownMenu>
      <SimpleTooltip tip={GUIDE_QUESTION}>
        <DropdownMenuTrigger
          aria-label={GUIDE_QUESTION}
          className={SIDEBAR_ICON_BUTTON}
        >
          <CircleQuestionMark className="size-3.5" />
        </DropdownMenuTrigger>
      </SimpleTooltip>
      <DropdownMenuContent side="top" sideOffset={6}>
        <SidebarGuideMenuItemsView choices={choices} onPick={onPick} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// Each harness asks for a terminal when there are any to ask between.
export function SidebarGuideMenuItemsView({
  choices: { harnesses, terminals },
  onPick,
}: {
  choices: GuideChoices;
  onPick: (start: GuideStart) => void;
}) {
  return (
    <DropdownMenuGroup>
      <DropdownMenuLabel>{GUIDE_QUESTION}</DropdownMenuLabel>
      {harnesses.map((harness) => {
        const row = (
          <>
            <AppIconView id={harness} className="size-3.5" />
            {harnessLabel(harness)}
          </>
        );
        return terminals.length === 0 ? (
          <DropdownMenuItem key={harness} onClick={() => onPick({ harness })}>
            {row}
          </DropdownMenuItem>
        ) : (
          <DropdownMenuSub key={harness}>
            <DropdownMenuSubTrigger>{row}</DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              {terminals.map(({ id, label }) => (
                <DropdownMenuItem
                  key={id}
                  onClick={() => onPick({ harness, terminal: id })}
                >
                  <AppIconView id={id} className="size-3.5" />
                  {label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        );
      })}
    </DropdownMenuGroup>
  );
}

// One shape for the sidebar's route buttons: icon, and the active
// highlight on the page's own path. The match is exact, so Projects
// ("/") doesn't light on every page.
function NavIconButton({
  active,
  onClick,
  label,
  tip,
  children,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  tip?: ReactNode;
  children: ReactNode;
}) {
  return (
    <SimpleTooltip tip={tip} delay={0}>
      <button
        type="button"
        onClick={onClick}
        aria-label={label}
        aria-current={active ? "page" : undefined}
        className={cn(
          SIDEBAR_ICON_BUTTON,
          "group relative",
          active && "bg-accent text-foreground",
        )}
      >
        {children}
      </button>
    </SimpleTooltip>
  );
}
