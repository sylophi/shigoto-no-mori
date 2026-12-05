import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { CircleSlash, Layers2, Loader2 } from "lucide-react";
import { Button } from "../../../primitives/button.tsx";
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "../../../primitives/dropdown-menu.tsx";
import { ErrorBanner } from "../../../primitives/error-banner.tsx";
import { SegmentedControl } from "../../../primitives/segmented-control.tsx";
import {
  SPLIT_BUTTON_MAIN,
  SplitButton,
} from "../../../primitives/split-button.tsx";
import { SimpleTooltip } from "../../../primitives/tooltip.tsx";
import {
  type describeMergeVerdict,
  MERGE_METHOD_LABEL,
} from "../../../lib/pullRequest.ts";
import type {
  MergeMethod,
  PullRequestDetail,
} from "@shigomori/contracts/schemas";
import { ChecksPopoverView } from "./ChecksPopoverView.tsx";
import { MergeStatusView } from "./MergeStatusView.tsx";
import { ReviewsPopoverView } from "./ReviewsPopoverView.tsx";
import {
  type MergeBoxMode,
  STACK_REACH_OPTIONS,
  type StackReach,
} from "./mergeReach.ts";

export interface MergeControls {
  // "arm" enables auto-merge, "armed" has it enabled.
  mode: MergeBoxMode;
  label: string;
  pendingLabel: string;
  landsStack: boolean;
  blocked: string | null;
  disabled: boolean;
  pending: boolean;
  armed: boolean;
  onMerge: () => void;
  others: readonly MergeMethod[];
  onPickMethod: (method: MergeMethod) => void;
  onClosePullRequest: () => void;
  reach?: { value: StackReach; onPick: (reach: StackReach) => void };
  draftPending: boolean;
  onToggleDraft: () => void;
  disablePending: boolean;
  onDisableAutoMerge: () => void;
  error: string | undefined;
  disableError: string | undefined;
  draftError: string | undefined;
}

export function MergeBoxView({
  pr,
  hasMethod,
  verdict,
  compact: posed,
  merge,
}: {
  pr: PullRequestDetail;
  hasMethod: boolean;
  verdict: ReturnType<typeof describeMergeVerdict>;
  // A sheet's pose. Left out, the row measures what it has room for.
  compact?: { reviews: boolean; status: boolean };
  // Null without a merge method, or on a peer that takes no commands from here.
  merge: MergeControls | null;
}): ReactNode {
  const canMerge = hasMethod;
  // The reviews' words would only repeat a status that names them.
  const reviewsSaid = verdict.by === "reviews";
  const rowRef = useRef<HTMLDivElement>(null);
  const compact = useCompactChips(rowRef, reviewsSaid, merge !== null, posed);
  const statusItems = (
    <>
      {canMerge ? (
        <MergeStatusView pr={pr} verdict={verdict} compact={compact.status} />
      ) : (
        <>
          <p className="inline-flex items-center gap-2 text-sm text-muted-foreground">
            <CircleSlash aria-hidden className="size-3.5 shrink-0" />
            No merge methods are enabled for this repo.
          </p>
          <ChecksPopoverView pr={pr} />
        </>
      )}
      <ReviewsPopoverView pr={pr} compact={reviewsSaid || compact.reviews} />
    </>
  );

  if (merge === null) {
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {statusItems}
      </div>
    );
  }

  // Auto-merge is armed. Calling it off is reversible, so no two-step confirm.
  const disableButton = (
    <Button
      type="button"
      size="sm"
      variant="outline"
      disabled={merge.disablePending}
      onClick={merge.onDisableAutoMerge}
    >
      {merge.disablePending ? (
        <>
          <Loader2 aria-hidden className="size-3.5 animate-spin" />
          Disabling…
        </>
      ) : (
        "Disable auto-merge"
      )}
    </Button>
  );

  const mergeButton = (
    <Button
      type="button"
      size="sm"
      variant={merge.armed ? "default" : "outline"}
      disabled={merge.disabled}
      onClick={merge.onMerge}
      className={SPLIT_BUTTON_MAIN}
    >
      {merge.pending ? (
        <>
          <Loader2 aria-hidden className="size-3.5 animate-spin" />
          {merge.pendingLabel}
        </>
      ) : merge.armed ? (
        "Click again to confirm"
      ) : (
        <>
          {merge.landsStack && <Layers2 aria-hidden className="size-3.5" />}
          {merge.label}
        </>
      )}
    </Button>
  );

  return (
    <div className="space-y-2">
      <div ref={rowRef} className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {statusItems}
        {/* The merge button and its method menu are one item, so they wrap together. */}
        <div className="ml-auto inline-flex flex-wrap items-center justify-end gap-2">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={merge.draftPending || merge.pending}
            onClick={merge.onToggleDraft}
            className="text-muted-foreground hover:text-foreground"
          >
            {merge.draftPending ? (
              <>
                <Loader2 aria-hidden className="size-3.5 animate-spin" />
                Updating…
              </>
            ) : pr.isDraft ? (
              "Mark as ready"
            ) : (
              "Convert to draft"
            )}
          </Button>
          {merge.reach && (
            <SegmentedControl
              value={merge.reach.value}
              onChange={merge.reach.onPick}
              options={STACK_REACH_OPTIONS}
              disabled={merge.pending}
              aria-label="How far up the stack to merge"
              optionClassName="px-2 py-0.5 text-xs"
            />
          )}
          {merge.mode === "armed" ? (
            disableButton
          ) : (
            <SplitButton
              main={
                <SimpleTooltip tip={merge.blocked}>{mergeButton}</SimpleTooltip>
              }
              variant="outline"
              disabled={merge.pending || merge.draftPending}
              menuLabel="More ways to finish the pull request"
            >
              {merge.others.map((method) => (
                <DropdownMenuItem
                  key={method}
                  disabled={merge.disabled}
                  onClick={() => merge.onPickMethod(method)}
                >
                  {MERGE_METHOD_LABEL[method]}
                </DropdownMenuItem>
              ))}
              {merge.others.length > 0 && <DropdownMenuSeparator />}
              <DropdownMenuItem
                variant="destructive"
                onClick={merge.onClosePullRequest}
              >
                Close pull request…
              </DropdownMenuItem>
            </SplitButton>
          )}
        </div>
      </div>
      {merge.error !== undefined && (
        <ErrorBanner
          message={merge.error}
          title={
            merge.mode === "arm"
              ? "Couldn't enable auto-merge"
              : "Couldn't merge the pull request"
          }
        />
      )}
      {merge.disableError !== undefined && (
        <ErrorBanner
          message={merge.disableError}
          title="Couldn't disable auto-merge"
        />
      )}
      {merge.draftError !== undefined && (
        <ErrorBanner
          message={merge.draftError}
          title="Couldn't change the draft state"
        />
      )}
    </div>
  );
}

// When the row can't hold everything on one line, the reviews' words go
// first, then the status's. Widths are kept from when each last showed, so
// the answer doesn't flip back and forth as the words come and go.
function useCompactChips(
  rowRef: React.RefObject<HTMLElement | null>,
  reviewsSaid: boolean,
  // The row comes with the merge controls.
  present: boolean,
  posed: { reviews: boolean; status: boolean } | undefined,
): { reviews: boolean; status: boolean } {
  const [level, setLevel] = useState(0);
  const widths = useRef({ reviews: 0, status: 0 });
  useLayoutEffect(() => {
    const row = rowRef.current;
    if (!row || posed) return;
    const gapOf = (el: Element) =>
      parseFloat(getComputedStyle(el).columnGap) || 0;
    const check = () => {
      const label = (key: "reviews" | "status") =>
        row.querySelector<HTMLElement>(`[data-${key}-label]`);
      for (const key of ["reviews", "status"] as const) {
        const el = label(key);
        if (el?.parentElement) {
          widths.current[key] = el.scrollWidth + gapOf(el.parentElement);
        }
      }
      const reviews = reviewsSaid ? 0 : widths.current.reviews;
      const status = widths.current.status;
      const items = [...row.children] as HTMLElement[];
      const full =
        items.reduce((sum, el) => sum + el.offsetWidth, 0) +
        gapOf(row) * (items.length - 1) +
        (label("reviews") ? 0 : reviews) +
        (label("status") ? 0 : status);
      const room = row.clientWidth;
      setLevel(full <= room ? 0 : full - reviews <= room ? 1 : 2);
    };
    const resize = new ResizeObserver(check);
    const watch = () => {
      resize.disconnect();
      resize.observe(row);
      for (const child of row.children) resize.observe(child);
      check();
    };
    watch();
    // A chip that swaps its element or its words resizes nothing already
    // watched, and nor does a font loading.
    const mutations = new MutationObserver(watch);
    mutations.observe(row, {
      childList: true,
      subtree: true,
      characterData: true,
    });
    void row.ownerDocument.fonts.ready.then(check);
    return () => {
      resize.disconnect();
      mutations.disconnect();
    };
  }, [rowRef, reviewsSaid, present, posed]);
  return posed ?? { reviews: level >= 1, status: level >= 2 };
}
