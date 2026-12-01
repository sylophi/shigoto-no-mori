import { createContext, use, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Tabs } from "@base-ui/react/tabs";
import {
  ChevronDown,
  ChevronRight,
  PanelBottom,
  PanelRight,
  Plus,
  SquareArrowOutUpRight,
  X,
} from "lucide-react";
import { CenteredMessage } from "../../primitives/centered-message.tsx";
import { IconButton } from "../../primitives/icon-button.tsx";
import { SimpleTooltip } from "../../primitives/tooltip.tsx";
import { useRevealPicked } from "../../hooks/useRevealPicked.ts";
import { cn, dragRegion } from "../../lib/utils.ts";

const ToolbarSlot = createContext<HTMLElement | null>(null);

// A portal, since the state is the body's (a script console's run) and the
// body renders inside the tabs.
export function TerminalTabToolbar({ children }: { children: ReactNode }) {
  const slot = use(ToolbarSlot);
  return slot === null ? null : createPortal(children, slot);
}

export type TerminalTab = {
  readonly id: string;
  readonly label: string;
};

export function TerminalTabsView({
  tabs,
  selectedId,
  onSelect,
  onClose,
  onNew,
  side = false,
  onDock,
  onPopOut,
  onHide,
  titleBar = false,
  note = null,
  children,
}: {
  tabs: readonly TerminalTab[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
  onNew?: () => void;
  side?: boolean;
  onDock?: () => void;
  onPopOut?: () => void;
  onHide?: () => void;
  titleBar?: boolean;
  // Shown in place of the bodies while none can be (a peer that takes no
  // commands).
  note?: string | null;
  children: ReactNode;
}) {
  const [toolbar, setToolbar] = useState<HTMLElement | null>(null);
  const buttons = [onPopOut, onDock, onHide].filter(Boolean).length;
  const listRef = useRevealPicked(
    selectedId,
    tabs.map((tab) => tab.id),
  );
  return (
    <Tabs.Root
      data-slot="terminal-tabs"
      value={selectedId}
      onValueChange={(id: string) => onSelect(id)}
      className="flex h-full min-h-0 flex-col bg-card"
    >
      {/* Clears the title-bar drag strip when docked at the side. As a title bar
          it centers on the traffic lights (y=23, main/electron/windows.ts). */}
      <div
        className={cn(
          "relative flex shrink-0 flex-wrap items-center gap-x-2",
          ["pr-3", "pr-9", "pr-16", "pr-23"][buttons],
          titleBar
            ? "pt-[7px] pl-[92px] sidebar-right:pt-0 sidebar-right:pr-caption sidebar-right:pl-3"
            : "pl-3",
          onHide ? "phone:pr-9" : "phone:pr-3",
        )}
        style={titleBar ? dragRegion("drag") : undefined}
      >
        {/* The tabs scroll before the controls wrap under them. */}
        <div
          className="flex h-8 max-w-max min-w-0 grow basis-28 items-center gap-1"
          style={dragRegion("no-drag")}
        >
          <Tabs.List
            ref={listRef}
            activateOnFocus
            aria-label="Terminals"
            className="flex min-w-0 [scrollbar-width:none] items-center gap-1 overflow-x-auto"
          >
            {tabs.map((tab) => {
              const selected = tab.id === selectedId;
              return (
                <div
                  key={tab.id}
                  data-slot="terminal-tab"
                  className={cn(
                    "group flex h-6 shrink-0 items-center rounded-full pr-0.5 text-xs transition-colors",
                    selected
                      ? "bg-accent text-accent-foreground"
                      : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
                  )}
                >
                  <Tabs.Tab
                    value={tab.id}
                    data-slot="terminal-tab-pick"
                    aria-label={tab.label}
                    className="flex h-full items-center pl-2.5"
                  >
                    <SimpleTooltip whenTruncated tip={tab.label}>
                      <span className="max-w-40 truncate">{tab.label}</span>
                    </SimpleTooltip>
                  </Tabs.Tab>
                  <IconButton
                    aria-label={`Close ${tab.label}`}
                    onClick={() => onClose(tab.id)}
                    reveal={!selected}
                    className="ml-0.5 rounded-full p-0.5 group-hover:opacity-100 hover:bg-foreground/10"
                  >
                    <X className="size-3" />
                  </IconButton>
                </div>
              );
            })}
          </Tabs.List>
          {onNew && (
            <IconButton
              aria-label="New terminal"
              onClick={onNew}
              className="shrink-0 rounded-full"
            >
              <Plus className="size-3.5" />
            </IconButton>
          )}
        </div>
        {/* Its controls carve their clicks out of a title bar, and the
            room between them still drags the window. */}
        <div
          ref={setToolbar}
          className="ml-auto flex h-8 items-center gap-2 *:[app-region:no-drag] empty:hidden"
        />
        {/* Out of the flow, so it stays on the first line when the
            controls wrap. */}
        <div
          className={cn(
            "absolute right-2 flex h-8 items-center gap-1",
            titleBar ? "top-[7px]" : "top-0",
          )}
          style={dragRegion("no-drag")}
        >
          {onPopOut && (
            <IconButton
              aria-label="Open in new window"
              onClick={onPopOut}
              className="rounded-full phone:hidden"
            >
              <SquareArrowOutUpRight className="size-3.5" />
            </IconButton>
          )}
          {onDock && (
            <IconButton
              aria-label={side ? "Dock to the bottom" : "Dock to the side"}
              onClick={onDock}
              className="rounded-full phone:hidden"
            >
              {side ? (
                <PanelBottom className="size-3.5" />
              ) : (
                <PanelRight className="size-3.5" />
              )}
            </IconButton>
          )}
          {onHide && (
            <IconButton
              aria-label="Hide terminals"
              onClick={onHide}
              className="rounded-full"
            >
              {side ? (
                <ChevronRight className="size-3.5" />
              ) : (
                <ChevronDown className="size-3.5" />
              )}
            </IconButton>
          )}
        </div>
      </div>
      <div className="min-h-0 flex-1">
        {note !== null ? (
          <CenteredMessage className="px-3 text-center">{note}</CenteredMessage>
        ) : (
          <ToolbarSlot value={toolbar}>{children}</ToolbarSlot>
        )}
      </div>
    </Tabs.Root>
  );
}
