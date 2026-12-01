import type { ReactNode } from "react";
import { BackButton } from "../../../primitives/back-button.tsx";
import { SegmentedControl } from "../../../primitives/segmented-control.tsx";
import { cn } from "../../../lib/utils.ts";

export type GitTab = "changes" | "stashes" | "history";

// Also none where it couldn't be read: the Changes tab's own list says so.
const counted = (label: string, count: number | null) =>
  count ? `${label} ${count}` : label;

// The two most used tabs sit at the ends, the easier targets. A switch
// replaces the page's entry, so Back still leaves.
export function GitPageSidebarView({
  tab,
  onTab,
  warmTab,
  changedCount,
  stashCount,
  hasHistory,
  banner,
  files,
  onBack,
  stashList,
  historyList,
}: {
  tab: GitTab;
  onTab: (tab: GitTab) => void;
  warmTab?: (tab: GitTab) => void;
  changedCount: number | null;
  stashCount: number;
  hasHistory: boolean;
  banner: ReactNode;
  files?: ReactNode;
  onBack?: () => void;
  stashList: ReactNode;
  historyList: ReactNode;
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="px-2 pb-1.5">
        <SegmentedControl
          aria-label="Git view"
          className="w-full"
          optionClassName="flex-1 justify-center px-1 py-0.5 text-xs"
          value={tab}
          onChange={onTab}
          warm={warmTab}
          options={[
            {
              value: "changes",
              label: counted("Changes", changedCount),
            },
            {
              value: "stashes",
              label: counted("Stashes", stashCount),
            },
            { value: "history", label: "History", disabled: !hasHistory },
          ]}
        />
      </div>
      {tab === "changes" ? (
        <>
          <div className="px-2 pb-1.5 empty:hidden">{banner}</div>
          {files}
        </>
      ) : (
        <>
          {onBack && (
            <>
              <div className="px-2">
                <BackButton
                  label={tab === "stashes" ? "Stashes" : "Commits"}
                  onClick={onBack}
                  className="ml-0"
                />
              </div>
              {files}
            </>
          )}
          {/* Hidden rather than unmounted, so going back finds the list as it
              was left: its scroll, its search, its earlier commits open. */}
          <div
            className={cn("flex min-h-0 flex-1 flex-col", onBack && "hidden")}
          >
            {tab === "stashes" ? stashList : historyList}
          </div>
        </>
      )}
    </div>
  );
}
