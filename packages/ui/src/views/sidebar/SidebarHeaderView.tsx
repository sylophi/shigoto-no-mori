import { useState } from "react";
import { SimpleTooltip } from "../../primitives/tooltip.tsx";
import { cn, dragRegion } from "../../lib/utils.ts";

type DevAffordance = {
  showDevStyle: boolean;
  onRevealProd: () => void;
};

type ThemeHeaderProps = DevAffordance & {
  hasLocalHost: boolean;
  badge: string | undefined;
};

export function SidebarHeaderView({
  hasLocalHost,
  isExperimental,
  isDev,
}: {
  hasLocalHost: boolean;
  isExperimental: boolean;
  isDev: boolean;
}) {
  const [revealProd, setRevealProd] = useState(false);
  const props = {
    showDevStyle: isDev && !revealProd,
    onRevealProd: () => setRevealProd(true),
    hasLocalHost,
    badge: !hasLocalHost ? "web" : isExperimental ? "experimental" : undefined,
  };
  return (
    <>
      <DoubutsuBrandHeader {...props} />
      <DefaultSidebarHeader {...props} />
    </>
  );
}

const STICKER =
  "-rotate-6 rounded-full px-2 py-0.75 text-3xs leading-none font-black tracking-widest uppercase";

function DoubutsuBrandHeader({
  showDevStyle,
  onRevealProd,
  hasLocalHost,
  badge,
}: ThemeHeaderProps) {
  return (
    <>
      {/* Reserves the desktop title-bar strip (traffic lights end at y=30, Windows caption buttons are 32px). */}
      {hasLocalHost && (
        <div
          className="doubutsu-only h-9.5 shrink-0"
          style={dragRegion("drag")}
        />
      )}
      <div
        className={cn(
          "doubutsu-only relative mx-3 mb-2 overflow-hidden rounded-2xl bg-card px-5 pt-4 pb-5",
          !hasLocalHost && "mt-3",
        )}
      >
        <h1
          className={cn(
            "relative z-[1] text-[28px] leading-none font-black tracking-tight",
            showDevStyle ? "text-primary" : "text-foreground",
          )}
        >
          仕事の森
        </h1>
        <span className="relative z-[1] mt-1.5 block text-xs leading-normal font-bold text-muted-foreground">
          Shigoto no Mori
        </span>
        <span className="absolute top-3 right-3 z-[2] flex flex-col items-center">
          {badge !== undefined && (
            <span
              className={cn(STICKER, "bg-secondary text-secondary-foreground")}
            >
              {badge}
            </span>
          )}
          {showDevStyle && (
            <SimpleTooltip tip="Dev build. Click to preview production styling">
              <button
                type="button"
                onClick={onRevealProd}
                className={cn(
                  STICKER,
                  "bg-primary text-primary-foreground",
                  badge !== undefined && "-mt-px rotate-[8deg]",
                )}
              >
                dev
              </button>
            </SimpleTooltip>
          )}
        </span>
        <span
          aria-hidden
          className="pointer-events-none absolute -right-4 -bottom-10 text-[140px] leading-none font-black text-[var(--doubutsu-watermark)] opacity-15 select-none"
        >
          森
        </span>
      </div>
    </>
  );
}

// Plain-only chip: avoid ChipButton since doubutsu restyles data-slot="chip".
const HEADER_CHIP =
  "shrink-0 rounded-md border border-border bg-muted px-1.5 py-0.5 font-mono text-4xs leading-none font-medium tracking-widest text-muted-foreground uppercase";

function DefaultSidebarHeader({
  showDevStyle,
  onRevealProd,
  hasLocalHost,
  badge,
}: ThemeHeaderProps) {
  return (
    <div
      // Desktop inset clears traffic lights (y=23) or Windows caption buttons.
      className={cn(
        "plain-only flex items-center gap-2",
        hasLocalHost
          ? "h-11.5 px-3 pl-[92px] sidebar-right:pr-caption sidebar-right:pl-4"
          : "h-13 px-4",
      )}
      style={hasLocalHost ? dragRegion("drag") : undefined}
    >
      <div className="min-w-0 flex-1 truncate text-[13px] font-semibold tracking-tight">
        Shigoto no Mori
      </div>
      {badge !== undefined && <span className={HEADER_CHIP}>{badge}</span>}
      {showDevStyle && (
        <SimpleTooltip tip="Dev build. Click to preview production styling">
          <button
            type="button"
            onClick={onRevealProd}
            style={dragRegion("no-drag")}
            className={cn(
              HEADER_CHIP,
              "transition-colors hover:border-foreground/25 hover:text-foreground",
            )}
          >
            dev
          </button>
        </SimpleTooltip>
      )}
    </div>
  );
}
