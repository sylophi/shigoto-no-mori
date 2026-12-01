import {
  hasTrailingSlash,
  normalizeForSubmit,
} from "@shigomori/contracts/projectPaths";
import { useBrowseListing } from "@/hooks/fs/useBrowseListing";
import { useFsIsGitRepo } from "@/hooks/fs/useFsIsGitRepo";
import { useDebouncedValue } from "@/hooks/ui/useDebouncedValue";

const PROBE_PAUSE_MS = 250;

interface UseBrowseStateOptions {
  query: string;
  setQuery: (value: string) => void;
  setHighlighted: (value: string) => void;
  enabled: boolean;
}

export function useBrowseState(opts: UseBrowseStateOptions) {
  const { query, enabled } = opts;
  const browse = useBrowseListing(opts);
  const { listing, leafFilter } = browse;

  const submitTarget = normalizeForSubmit(query);
  // Only a yes is taken from the listing: it leaves out dotfolders and
  // symlinks, and misses bare repos. A name being typed waits for a pause
  // before the probe. A path ending in a slash is asked at once, so ↩ right
  // after walking into a repo means "add".
  const typingLeaf = !hasTrailingSlash(query);
  const listedAsRepo =
    typingLeaf &&
    (listing?.entries.some(
      (entry) => entry.name === leafFilter && entry.isGitRepo,
    ) ??
      false);
  const pausedTarget = useDebouncedValue(submitTarget, PROBE_PAUSE_MS);
  const probeTarget = typingLeaf ? pausedTarget : submitTarget;
  const { data: probedIsGitRepo = false, isLoading: probing } = useFsIsGitRepo(
    probeTarget,
    enabled && !listedAsRepo,
  );
  const targetIsGitRepo =
    listedAsRepo || (probeTarget === submitTarget && probedIsGitRepo);
  // ↩ must not read "not a repo" off a guess, or a path pasted and entered
  // at once scans its parent instead.
  const targetSettled =
    listedAsRepo || (probeTarget === submitTarget && !probing);

  return { ...browse, submitTarget, targetIsGitRepo, targetSettled };
}
