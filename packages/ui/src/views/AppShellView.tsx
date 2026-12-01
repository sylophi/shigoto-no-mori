// The sidebar comes first in the document on either side, so keyboard
// focus starts in it.
import type { MouseEvent, ReactNode } from "react";
import { BackButton } from "../primitives/back-button.tsx";
import { cn, dragRegion } from "../lib/utils.ts";

export const SIDEBAR_MIN = 200;
export const SIDEBAR_MAX = 400;
export const SIDEBAR_DEFAULT = 240;

interface AppShellViewProps {
  phone: boolean;
  hasLocalHost: boolean;
  // Null for a page in place of the app, which takes the whole window.
  sidebar?: ReactNode;
  sidebarWidth?: number;
  onResizeStart?: (event: MouseEvent<HTMLDivElement>) => void;
  backBar?: ReactNode;
  tabBar?: ReactNode;
  // iOS Safari tints its status bar from a fixed element along the top
  // edge, at least about 6px tall, else from the body.
  statusBarEdge?: boolean;
  toasts?: ReactNode;
  overlays?: ReactNode;
  band?: ReactNode;
  children: ReactNode;
}

export function AppShellView({
  phone,
  hasLocalHost,
  sidebar,
  sidebarWidth = SIDEBAR_DEFAULT,
  onResizeStart,
  backBar,
  tabBar,
  statusBarEdge,
  toasts,
  overlays,
  band,
  children,
}: AppShellViewProps) {
  return (
    <div
      className={cn(
        "relative flex h-full overflow-hidden text-foreground sidebar-right:flex-row-reverse",
        // A notched phone draws under its status bar (viewport-fit=cover
        // in the page's meta), so the frame steps down past it.
        phone && "pt-[env(safe-area-inset-top)]",
      )}
    >
      {statusBarEdge && (
        <div
          aria-hidden
          data-slot="phone-top-edge"
          className="pointer-events-none fixed inset-x-0 top-0 z-50 h-[max(--spacing(3),env(safe-area-inset-top))] bg-background"
        />
      )}
      {!phone && sidebar !== null && (
        <>
          <div style={{ width: sidebarWidth }} className="shrink-0">
            {sidebar}
          </div>
          <div
            onMouseDown={onResizeStart}
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize sidebar"
            tabIndex={-1}
            className="relative w-px shrink-0 cursor-col-resize bg-border"
          >
            <div className="absolute inset-y-0 -left-1 w-2" />
          </div>
        </>
      )}

      {toasts}

      <div className="flex h-full min-w-0 flex-1 flex-col">
        {phone && backBar}
        {band}
        <main
          data-doubutsu-zone="main"
          className="relative flex h-full min-w-0 flex-1 flex-col overflow-hidden bg-background"
        >
          {/* Only with a title bar: in a browser the strip would be an
              invisible layer swallowing taps along the top. */}
          {hasLocalHost && (
            <div
              aria-hidden
              className="pointer-events-none absolute inset-x-0 top-0 z-30 h-7"
              style={dragRegion("drag")}
            />
          )}
          {children}
        </main>
        {phone && tabBar}
      </div>

      {overlays}
    </div>
  );
}

// Its full touch height is drawn, not left to the hit-area net: the page
// body under the bar is later in the document and would win the overhang.
export function PhoneBackBarView({
  label,
  onBack,
}: {
  label: string;
  onBack: () => void;
}) {
  return (
    <header className="flex shrink-0 items-center border-b border-border bg-card px-4 py-1">
      <BackButton label={label} onClick={onBack} className="min-h-10 text-sm" />
    </header>
  );
}
