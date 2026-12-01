import { useState } from "react";
import { CONFIRM_QUICK_MS, useConfirmTwice } from "@/hooks/ui/useConfirmTwice";
import { useDisablePullRequestAutoMerge } from "@/hooks/pullRequests/useDisablePullRequestAutoMerge";
import { useMergePullRequest } from "@/hooks/pullRequests/useMergePullRequest";
import { useSetPullRequestDraft } from "@/hooks/pullRequests/useSetPullRequestDraft";
import {
  armsAutoMerge,
  autoMergeButtonLabel,
  describeArmedAutoMerge,
  describeMergeState,
  MERGE_METHOD_LABEL,
  resolveMergeMethod,
} from "@shigomori/ui/lib/pullRequest.ts";
import {
  stackMergeSet,
  type PullRequestStack,
} from "@shigomori/contracts/pullRequestStack";
import type {
  MergeMethod,
  PullRequestDetail,
  RepoMergeConfig,
  Worktree,
} from "@shigomori/contracts/schemas";
import type {
  MergeBoxMode,
  StackReach,
} from "@shigomori/ui/views/worktreeDetail/pullRequests/mergeReach.ts";
import type { MergeControls } from "@shigomori/ui/views/worktreeDetail/pullRequests/MergeBoxView.tsx";

interface UseMergeBoxArgs {
  worktree: Worktree;
  pr: PullRequestDetail;
  repoConfig: RepoMergeConfig | null;
  lastMergeMethod: MergeMethod | undefined;
  stack: PullRequestStack | null;
}

// In a stack the merge is never this PR alone into the branch below (GitHub
// refuses that on its own stacks). It lands the open PRs from the bottom up to
// the reach, asked for by the top of that set.
interface MergePlan {
  number: number;
  count: number;
  blocked: string | null;
}

function planFor(
  stack: PullRequestStack | null,
  pr: PullRequestDetail,
  reach: StackReach,
): MergePlan {
  if (!stack) return { number: pr.number, count: 1, blocked: null };
  const target = reach === "stack" ? stack.entries.length - 1 : stack.index;
  const set = stackMergeSet(stack, target);
  if (set === null) {
    return {
      number: pr.number,
      count: target + 1,
      blocked: "A closed pull request sits in the stack",
    };
  }
  const draft = set.find((entry) => entry.pr.isDraft);
  return {
    number: stack.entries[target]?.pr.number ?? pr.number,
    count: set.length,
    blocked: draft
      ? draft.pr.number === pr.number
        ? "Draft"
        : `#${draft.pr.number} in the stack is a draft`
      : null,
  };
}

export function useMergeBox({
  worktree,
  pr,
  repoConfig,
  lastMergeMethod,
  stack,
}: UseMergeBoxArgs) {
  const merge = useMergePullRequest();
  const setDraft = useSetPullRequestDraft();
  const disableAutoMerge = useDisablePullRequestAutoMerge();
  const { armed, trigger, reset } = useConfirmTwice(CONFIRM_QUICK_MS);
  const { primary, allowed } = resolveMergeMethod(repoConfig, lastMergeMethod);
  const armedWith = pr.autoMerge;
  const mode: MergeBoxMode =
    armedWith !== null
      ? "armed"
      : armsAutoMerge(repoConfig, pr, stack !== null)
        ? "arm"
        : "merge";
  const mergeState = describeMergeState(
    pr.mergeState,
    pr.isDraft,
    mode === "arm",
  );
  const status =
    armedWith !== null ? describeArmedAutoMerge(armedWith) : mergeState;
  // Kept local so picking a method on one worktree doesn't bleed into another.
  const [pickedMethod, setPickedMethod] = useState<MergeMethod | null>(null);
  // Up to here by default: landing more than the page says is the surprise
  // to avoid.
  const [pickedReach, setReach] = useState<StackReach>("upTo");

  const atTop = stack !== null && stack.index === stack.entries.length - 1;
  const showReach = stack !== null && !atTop && mode !== "armed";
  const reach: StackReach = atTop ? "stack" : pickedReach;
  const plan = planFor(stack, pr, reach);
  const activeMethod =
    pickedMethod && allowed.includes(pickedMethod) ? pickedMethod : primary;
  const controls: Omit<MergeControls, "onClosePullRequest"> | null =
    activeMethod === null
      ? null
      : {
          mode,
          label:
            mode === "arm"
              ? autoMergeButtonLabel(activeMethod)
              : mergeLabel(activeMethod, reach, plan.count),
          pendingLabel:
            mode === "arm"
              ? "Enabling auto-merge…"
              : plan.count > 1
                ? "Merging stack…"
                : "Merging…",
          landsStack: plan.count > 1,
          blocked: plan.blocked,
          disabled:
            !mergeState.canMerge || plan.blocked !== null || merge.isPending,
          pending: merge.isPending,
          armed,
          onMerge: () =>
            trigger(() =>
              merge.mutate(
                {
                  projectId: worktree.projectId,
                  branch: worktree.branch,
                  number: plan.number,
                  method: activeMethod,
                  stack: stack !== null,
                },
                { onSuccess: () => reset() },
              ),
            ),
          others:
            mode === "armed" ? [] : allowed.filter((m) => m !== activeMethod),
          // Picking only swaps what the main button would run. Merging
          // directly would skip the two-step confirm.
          onPickMethod: (method) => {
            if (armed) reset();
            setPickedMethod(method);
          },
          reach: showReach
            ? {
                value: reach,
                onPick: (next) => {
                  if (armed) reset();
                  setReach(next);
                },
              }
            : undefined,
          draftPending: setDraft.isPending,
          onToggleDraft: () =>
            setDraft.mutate({
              projectId: worktree.projectId,
              branch: worktree.branch,
              number: pr.number,
              draft: !pr.isDraft,
            }),
          disablePending: disableAutoMerge.isPending,
          onDisableAutoMerge: () =>
            disableAutoMerge.mutate({
              projectId: worktree.projectId,
              branch: worktree.branch,
              number: pr.number,
            }),
          error: merge.error?.message,
          disableError: disableAutoMerge.error?.message,
          draftError: setDraft.error?.message,
        };
  return { mode, status, controls };
}

function mergeLabel(
  method: MergeMethod,
  reach: StackReach,
  count: number,
): string {
  const base = MERGE_METHOD_LABEL[method];
  if (count < 2) return base;
  return reach === "stack"
    ? `${base} stack (${count})`
    : `${base} up to here (${count})`;
}
