// The directory part is listed, and the last segment filters that listing
// by prefix.
import {
  ensureTrailingSep,
  getBrowseDirectoryPath,
  getBrowseLeafSegment,
  hasTrailingSlash,
} from "@shigomori/contracts/projectPaths";
import type { BrowseListing } from "@shigomori/ui/lib/browseListing.ts";
import { devicePaths } from "@shigomori/ui/lib/devicePaths.ts";
import { useFsListDirectory } from "@/hooks/fs/useFsListDirectory";
import { useFsListVolumes } from "@/hooks/fs/useFsListVolumes";
import { useRuntimeInfo } from "@/hooks/system/useRuntimeInfo";

interface UseBrowseListingOptions {
  query: string;
  setQuery: (value: string) => void;
  setHighlighted: (value: string) => void;
  enabled?: boolean;
}

export function useBrowseListing({
  query,
  setQuery,
  setHighlighted,
  enabled = true,
}: UseBrowseListingOptions): BrowseListing & {
  readonly canBrowseUp: boolean;
} {
  const paths = devicePaths(useRuntimeInfo().data?.homedir, query);
  const browseDir = getBrowseDirectoryPath(query);
  const leafFilter = hasTrailingSlash(query) ? "" : getBrowseLeafSegment(query);

  const listingEnabled =
    enabled && browseDir.length > 0 && hasTrailingSlash(browseDir);
  const {
    data: listing,
    isLoading,
    error,
  } = useFsListDirectory(browseDir, listingEnabled);

  const { data: volumes = [] } = useFsListVolumes(enabled);

  const filtered = (listing?.entries ?? []).filter((e) =>
    e.name.toLowerCase().startsWith(leafFilter.toLowerCase()),
  );

  const moveTo = (path: string) => {
    setQuery(path);
    setHighlighted("");
  };

  const parent = paths.parentOf(query);

  return {
    paths,
    browseDir,
    leafFilter,
    listingEnabled,
    listing,
    isLoading,
    error,
    filtered,
    canBrowseUp: hasTrailingSlash(query) && parent !== null,
    browseTo: (name) => moveTo(paths.childOf(query, name)),
    browseUp: () => {
      if (parent) moveTo(parent);
    },
    volumes,
    jumpTo: (path) => moveTo(ensureTrailingSep(path)),
  };
}
