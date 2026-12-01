import { errorMessageOf } from "@shigomori/contracts/errors";
import type { ShigomoriConfig } from "@shigomori/contracts/schemas";
import { useDefaultBranch } from "@/hooks/git/useDefaultBranch";
import { useShigomoriConfig } from "@/hooks/config/useShigomoriConfig";

// A form seeded from a failed read would save defaults over the file, so a
// failed read is its own state. The gate is on the data being absent, so a
// failed background refetch cannot swap out an open form and its edits.
export type ProjectConfigSeed =
  | { state: "loading" }
  | { state: "failed"; message: string; retry: () => void }
  | {
      state: "ready";
      config: ShigomoriConfig | null;
      resolvedDefaultBranch: string;
    };

export function useProjectConfigSeed(projectId: string): ProjectConfigSeed {
  const config = useShigomoriConfig(projectId);
  const branch = useDefaultBranch(projectId);
  if (config.data === undefined && config.isError) {
    return {
      state: "failed",
      message: `Couldn't load this project's config: ${errorMessageOf(config.error)}.`,
      retry: () => void config.refetch(),
    };
  }
  // Without the branch the skeleton would otherwise stay up for good.
  if (branch.data === undefined && branch.isError) {
    return {
      state: "failed",
      message: `Couldn't resolve the default branch: ${errorMessageOf(branch.error)}.`,
      retry: () => void branch.refetch(),
    };
  }
  if (config.data === undefined || branch.data === undefined) {
    return { state: "loading" };
  }
  return {
    state: "ready",
    config: config.data,
    resolvedDefaultBranch: branch.data,
  };
}
