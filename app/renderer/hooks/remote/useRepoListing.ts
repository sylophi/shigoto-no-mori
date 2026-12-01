import { useQueries } from "@tanstack/react-query";
import type { Project } from "@shigomori/contracts/schemas";
import type { PickerEntry } from "@shigomori/ui/views/shared/PathPickerView.tsx";
import type { RepoEntryHolder } from "@shigomori/ui/views/configure/OnlyInWorktreesView.tsx";
import { isHolder, useDeviceTargets } from "@/components/shared/deviceTargets";
import { carryOverListingQueryOptions } from "@/hooks/projects/useCarryOverListing";

export type RepoListingEntry = PickerEntry & {
  holders: RepoEntryHolder[];
  everywhere: boolean;
};

// Unioned across every device holding the repo, since the leave-out preset
// holds on every device and must offer a path that exists only on a peer.
// A name is ignored only when every holder says so: the preset must not
// leave out a path a checkout tracks.
export function useRepoListing(project: Project, relative: string) {
  const holders = useDeviceTargets(project).filter(isHolder);
  const listings = useQueries({
    queries: holders.map((holder) => ({
      ...carryOverListingQueryOptions(
        holder.project.id,
        relative,
        { deviceId: holder.deviceId, api: holder.api },
        { ruleIgnored: true },
      ),
      // A device without the folder fails for good.
      retry: false,
      meta: { silentError: true },
    })),
  });
  const answered = holders.flatMap((holder, index) => {
    const entries = listings[index]?.data;
    return entries === undefined ? [] : [{ device: holder.label, entries }];
  });
  // A call to a peer has no timeout, so rows show once one device answers.
  // isLoading, not isPending: an asleep device's disabled query stays pending
  // forever.
  const waiting =
    answered.length === 0 && listings.some((listing) => listing.isLoading);
  const failed = !waiting && answered.length === 0;
  return {
    data:
      waiting || failed ? undefined : unionListings(answered, holders.length),
    isPending: waiting,
    error: failed,
  };
}

function unionListings(
  answered: readonly {
    device: string;
    entries: readonly (PickerEntry & Omit<RepoEntryHolder, "device">)[];
  }[],
  // Every holder, answered or not: an entry is only everywhere once each is
  // known to have it.
  deviceCount: number,
): RepoListingEntry[] {
  const byName = new Map<string, RepoListingEntry>();
  for (const { device, entries } of answered) {
    for (const {
      name,
      isDirectory,
      ignored,
      inPrimary,
      worktrees,
    } of entries) {
      let held = byName.get(name);
      if (held === undefined) {
        held = { name, isDirectory, ignored, holders: [], everywhere: false };
        byName.set(name, held);
      }
      held.isDirectory ||= isDirectory;
      held.ignored &&= ignored;
      held.holders.push({ device, inPrimary, worktrees });
    }
  }
  for (const entry of byName.values()) {
    entry.everywhere =
      entry.holders.length === deviceCount &&
      entry.holders.every((holder) => holder.inPrimary);
  }
  return [...byName.values()].toSorted(
    (a, b) =>
      Number(b.isDirectory) - Number(a.isDirectory) ||
      a.name.localeCompare(b.name),
  );
}
