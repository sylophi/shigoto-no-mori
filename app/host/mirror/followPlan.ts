import { incomingRef } from "@shigomori/engine/Bundle";
import type {
  GitApplyRefusal,
  MirrorApplyGitStateResult,
  MirrorStatus,
} from "@shigomori/contracts/modules/mirror";
import {
  mirrorBranchFor,
  originalBranchOf,
} from "@shigomori/contracts/git/branches";
import {
  type GitHead,
  type GitState,
  type GitStateCore,
  sameHead,
} from "./gitState";

export type FollowableSession = {
  session: string;
  paused: boolean;
  status: MirrorStatus;
  successfulCycles: number;
  deviceId: string;
  projectId: string;
  worktreeId: string;
  localRoot: string;
  localWorktreeId: string;
  labels: Record<string, string>;
};

type BranchNames = {
  toLocal: (head: GitHead) => GitHead | null;
  toPeer: (head: GitHead) => GitHead | null;
};
export const SAME_NAMES: BranchNames = {
  toLocal: (head) => head,
  toPeer: (head) => head,
};
const rename =
  (map: (branch: string) => string | null) =>
  (head: GitHead): GitHead | null => {
    if (head.kind !== "branch") return head;
    const branch = map(head.branch);
    return branch === null ? null : { kind: "branch", branch };
  };
export const OFF_MIRROR_BRANCH =
  "the copy is on a branch without the mirror/ prefix. Check out a mirror/ branch there to keep following";

export const MIRROR_NAMES: BranchNames = {
  toLocal: rename(originalBranchOf),
  toPeer: rename(mirrorBranchFor),
};

export type Side = "here" | "there";

function whereIs(side: Side): string {
  return side === "here" ? "here" : "on the other device";
}

function refuser(side: Side): string {
  return side === "here" ? "this device" : "the other device";
}

function other(side: Side): string {
  return side === "here" ? "the other device" : "this device";
}

export function operationDetail(operation: string, side: Side): string {
  return `a ${operation} is in progress ${whereIs(side)}. Git follows again once it finishes`;
}

function describeRefusal(
  refusal: Exclude<GitApplyRefusal, { kind: "changed-locally" }>,
  side: Side,
): string {
  switch (refusal.kind) {
    case "operation-in-progress":
      return operationDetail(refusal.operation, side);
    case "missing-objects":
      return `${refuser(side)} is missing commits ${other(side)}'s state needs`;
    case "branch-checked-out":
      return `branch ${refusal.branch} is checked out at ${refusal.path} on ${refuser(side)}`;
    case "branch-ahead":
      return `branch ${refusal.branch} on ${refuser(side)} has commits ${other(side)} does not`;
  }
}

export function sameState(a: GitStateCore, b: GitStateCore): boolean {
  return (
    a.tip === b.tip && a.indexTree === b.indexTree && sameHead(a.head, b.head)
  );
}

export function core(state: GitState): GitStateCore {
  return { head: state.head, tip: state.tip, indexTree: state.indexTree };
}

export type Outcome =
  | { kind: "applied" }
  | { kind: "moved" }
  | { kind: "refused"; reason: string };

export function outcomeOf(
  result: MirrorApplyGitStateResult,
  side: Side,
): Outcome {
  if (result.applied) return { kind: "applied" };
  if (result.refusal.kind === "changed-locally") return { kind: "moved" };
  return { kind: "refused", reason: describeRefusal(result.refusal, side) };
}

export function refsToCarry(
  head: GitHead,
  tipMissing: boolean,
  indexRef: string | null,
  detachedReason: string,
): Outcome | { wantRefs: string[]; sweep: string[] } {
  const wantRefs: string[] = [];
  const sweep: string[] = [];
  if (tipMissing) {
    if (head.kind !== "branch") {
      return { kind: "refused", reason: detachedReason };
    }
    wantRefs.push(`refs/heads/${head.branch}`);
    sweep.push(incomingRef(head.branch));
  }
  if (indexRef !== null) {
    wantRefs.push(indexRef);
    sweep.push(indexRef);
  }
  return { wantRefs, sweep };
}

function decideIndex(
  agreed: GitStateCore,
  local: GitState,
  peer: GitState,
): "pull" | "push" | "diverged" {
  const localIndexMoved = local.indexTree !== agreed.indexTree;
  const peerIndexMoved = peer.indexTree !== agreed.indexTree;
  if (localIndexMoved && peerIndexMoved) return "diverged";
  if (peerIndexMoved) return "pull";
  return "push";
}

export type Direction = "pull" | "push" | "diverged";

export function decide(
  agreed: GitStateCore | null,
  local: GitState,
  peer: GitState,
): Direction | "ancestry" {
  // Compare indexes first when tips already match, so a half-applied state (ref
  // moved before an index lock failure) heals instead of reading as diverged.
  if (
    agreed !== null &&
    local.tip === peer.tip &&
    sameHead(local.head, peer.head)
  ) {
    return decideIndex(agreed, local, peer);
  }
  if (agreed === null) {
    // On equal tips with no prior agreement, the local original wins over the
    // copy.
    if (local.tip === peer.tip) return "push";
    return "ancestry";
  }
  // A moved tip or branch overrides index-only changes on the other side.
  const localTipMoved =
    local.tip !== agreed.tip || !sameHead(local.head, agreed.head);
  const peerTipMoved =
    peer.tip !== agreed.tip || !sameHead(peer.head, agreed.head);
  if (localTipMoved && peerTipMoved) return "diverged";
  if (peerTipMoved) return "pull";
  if (localTipMoved) return "push";
  return decideIndex(agreed, local, peer);
}

export function describeDivergence(local: GitState, peer: GitState): string {
  const parts: string[] = [];
  if (local.tip !== peer.tip) parts.push("both sides have new commits");
  if (!sameHead(local.head, peer.head)) parts.push("different branches");
  if (parts.length === 0 && local.indexTree !== peer.indexTree) {
    parts.push("different staged changes on both sides");
  }
  return parts.join(", ") || "both sides changed";
}
