import type React from "react";
import { cn } from "../../lib/utils.ts";
import { SimpleTooltip } from "../../primitives/tooltip.tsx";

export const PAGE_HEADER_PADDING =
  "px-6 pt-7 pb-4 phone:px-4 phone:pt-4 phone:pb-3";

// The bar's wrapper cancels the inset so the bar scrolls out under the
// header's edge. On the desktop, 10px centers the 26px pills on the traffic
// lights' y=23 (main/index.ts).
export const PAGE_HEADER_TABS_PADDING = "pt-4 phone:pt-3 desktop:pt-2.5";
export const PAGE_HEADER_TABS_ROW = "-mx-6 phone:-mx-4";

export function PageHeaderView({
  eyebrow,
  title,
  trailing,
  tabs,
  watermark,
}: {
  eyebrow?: React.ReactNode;
  title: React.ReactNode;
  trailing?: React.ReactNode;
  tabs?: React.ReactNode;
  watermark?: string;
}) {
  return (
    <header
      data-slot="page-header"
      className={cn(
        "relative flex flex-col overflow-hidden border-b border-border",
        PAGE_HEADER_PADDING,
        tabs && PAGE_HEADER_TABS_PADDING,
      )}
    >
      {/* Above the watermark: a long row's last tabs would run under the glyph. */}
      {tabs && (
        <div className={cn("relative z-[1] mb-3", PAGE_HEADER_TABS_ROW)}>
          {tabs}
        </div>
      )}
      <div className="relative z-[1] flex items-center gap-3">
        <div className="flex min-w-0 flex-1 flex-col">
          {eyebrow !== undefined && (
            <SimpleTooltip whenTruncated tip={eyebrow}>
              <span className="truncate text-xs text-muted-foreground">
                {eyebrow}
              </span>
            </SimpleTooltip>
          )}
          <SimpleTooltip whenTruncated tip={title}>
            <h1 className="truncate text-lg font-medium tracking-tight">
              {title}
            </h1>
          </SimpleTooltip>
        </div>
        {trailing}
      </div>
      {watermark && (
        <span
          aria-hidden
          className="doubutsu-only pointer-events-none absolute -top-6 right-2 text-[120px] leading-none font-black text-[var(--doubutsu-watermark)] opacity-10 select-none"
        >
          {watermark}
        </span>
      )}
    </header>
  );
}
