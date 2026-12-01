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
  onDoneArranging?: () => void;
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

// A hostless client's Devices button is always there: unconfigured or
// signed out, the page itself explains the state.
export function SidebarNavActionsView({
  hasLocalHost,
  pathname,
  live,
  updateReady,
  onNavigate,
}: {
  hasLocalHost: boolean;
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

// An exact match, so Projects ("/") doesn't light on every page.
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
