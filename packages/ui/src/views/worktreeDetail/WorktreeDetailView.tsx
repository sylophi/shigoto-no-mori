import type { ReactNode } from "react";
import {
  PAGE_HEADER_PADDING,
  PAGE_HEADER_TABS_PADDING,
  PAGE_HEADER_TABS_ROW,
} from "../shared/PageHeaderView.tsx";
import { PAGE_BODY } from "../shared/PageShellView.tsx";
import { Button } from "../../primitives/button.tsx";
import { CenteredMessage } from "../../primitives/centered-message.tsx";
import { SectionHeading } from "../../primitives/section-heading.tsx";
import { SimpleTooltip } from "../../primitives/tooltip.tsx";
import { PARTY_HOST } from "../villagers/BirthdayPartyView.tsx";
import { cn } from "../../lib/utils.ts";
import { LifecycleBannerView } from "./LifecycleBannerView.tsx";

export function WorktreeDetailView({
  party,
  copyTabs,
  projectName,
  onConfigure,
  location,
  marks,
  face,
  header,
  banner,
  locked,
  description,
  prLead,
  launch,
  prSection,
  git,
  ports,
  scripts,
  footer,
}: {
  party?: ReactNode;
  copyTabs?: ReactNode;
  projectName: string;
  onConfigure: () => void;
  location: ReactNode;
  marks: ReactNode;
  face: ReactNode;
  header: ReactNode;
  banner: string | null;
  locked: boolean;
  description?: ReactNode;
  prLead?: ReactNode;
  launch: ReactNode;
  prSection?: ReactNode;
  git: ReactNode;
  ports: ReactNode;
  scripts: ReactNode;
  footer: ReactNode;
}) {
  return (
    <div className="flex h-full flex-col">
      <header
        className={cn(
          "flex flex-col gap-2 border-b border-border",
          PAGE_HEADER_PADDING,
          "pb-5 phone:pb-4",
          copyTabs && PAGE_HEADER_TABS_PADDING,
          party && PARTY_HOST,
        )}
      >
        {party}
        {copyTabs && (
          <div className={cn("mb-1", PAGE_HEADER_TABS_ROW)}>{copyTabs}</div>
        )}
        <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          <SimpleTooltip tip={`Configure ${projectName}`}>
            <button
              type="button"
              onClick={onConfigure}
              className="-mx-1 shrink-0 rounded px-1 transition-colors hover:bg-accent hover:text-foreground"
            >
              {projectName}
            </button>
          </SimpleTooltip>
          {/* A phone has no room for the path: it shortens to noise. */}
          <span aria-hidden className="text-muted-foreground/40 phone:hidden">
            /
          </span>
          {location}
          {/* Held at the text line's height: the device chip overhangs
              it, so a peer's header is as tall as a local one. */}
          <span className="flex h-4 shrink-0 items-center gap-1.5 phone:ml-auto">
            {marks}
          </span>
        </div>
        <div className="flex min-w-0 items-center gap-3">
          {face}
          <div className="min-w-0 flex-1">{header}</div>
        </div>
      </header>

      {banner && <LifecycleBannerView label={banner} />}

      <div
        className={cn(
          PAGE_BODY,
          "phone:py-5",
          locked && "pointer-events-none opacity-50",
        )}
        aria-disabled={locked}
      >
        <div className="flex flex-col gap-10 phone:gap-8">
          <div className="space-y-5 empty:hidden">
            {description}
            {prLead}
          </div>

          {launch}
          {prSection}
          {git}
          {ports}
          <section className="space-y-3">
            <SectionHeading>Scripts</SectionHeading>
            {scripts}
          </section>
        </div>
      </div>

      {footer}
    </div>
  );
}

// A retry, since the worktrees query is silent on error.
export function WorktreeUnavailableView({ onRetry }: { onRetry?: () => void }) {
  if (onRetry === undefined) {
    return <CenteredMessage>Worktree not found.</CenteredMessage>;
  }
  return (
    <CenteredMessage className="flex-col gap-3">
      Couldn't load worktrees.
      <Button variant="outline" size="sm" onClick={onRetry}>
        Retry
      </Button>
    </CenteredMessage>
  );
}
