import { useQuery } from "@tanstack/react-query";
import { isGitHubRateLimitedError } from "@shigomori/contracts/errors";
import { shellRead } from "@/lib/queryKeys";
import { useApi } from "@/lib/runtime/pageApi";

// GitHub allows 60 unauthenticated calls an hour per address, shared with
// the CLI's update checks, so answers are kept and focus doesn't ask again.
// A rate-limit refusal won't lift within a retry's backoff, so it doesn't
// retry.
const HALF_HOUR_MS = 30 * 60 * 1000;

export function useReleases() {
  return useQuery({
    ...shellRead(useApi(), "releases", "list"),
    staleTime: HALF_HOUR_MS,
    gcTime: HALF_HOUR_MS,
    retry: (failures, error) =>
      failures < 3 && !isGitHubRateLimitedError(error),
    refetchOnWindowFocus: false,
    meta: { silentError: true },
  });
}
