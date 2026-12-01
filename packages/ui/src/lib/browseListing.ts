import type { DirectoryListing, Volume } from "@shigomori/contracts/schemas";
import type { DevicePaths } from "./devicePaths.ts";

// The last segment filters the directory's listing by prefix.
export type BrowseListing = {
  readonly paths: DevicePaths;
  readonly browseDir: string;
  readonly leafFilter: string;
  // The query ends in a slash.
  readonly listingEnabled: boolean;
  readonly listing: DirectoryListing | undefined;
  readonly isLoading: boolean;
  readonly error: Error | null;
  readonly filtered: DirectoryListing["entries"];
  readonly browseTo: (name: string) => void;
  readonly browseUp: () => void;
  readonly volumes: readonly Volume[];
  readonly jumpTo: (path: string) => void;
};
