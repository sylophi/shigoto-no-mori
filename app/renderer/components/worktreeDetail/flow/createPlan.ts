import type { CreatePlan } from "@shigomori/ui/views/worktreeDetail/flow/PullProgressView.tsx";
import {
  PROJECT_CONFIG_DEFAULTS,
  type Project,
  type ShigomoriConfig,
} from "@shigomori/contracts/schemas";
import { useShigomoriConfig } from "@/hooks/config/useShigomoriConfig";
import { usePortPoolActive } from "@/hooks/ports/usePortPoolActive";
import { worktreeIncludeExtras } from "@/lib/carryOverPaths";
import { useWorktreeIncludeStatus } from "@/hooks/projects/useWorktreeIncludeStatus";
import { useWorktrees } from "@/hooks/worktrees/useWorktrees";

function useSetupScript(localProject: Project | undefined): string {
  const { data: config } = useShigomoriConfig(localProject?.id ?? null);
  return config?.scripts?.setup?.trim() ?? "";
}

// Read outside the hook: the compiler takes a `use…` member for a hook.
const includesOn = (config: ShigomoriConfig | null | undefined) =>
  config?.useWorktreeInclude ?? PROJECT_CONFIG_DEFAULTS.useWorktreeInclude;

// The include status is read unconditionally so the two requests run side by
// side.
export function useCarryOverRows(localProject: Project | undefined): {
  rows: { path: string; tag: string }[];
  isPending: boolean;
} {
  const { data: config, isPending } = useShigomoriConfig(
    localProject?.id ?? null,
  );
  const { data: include } = useWorktreeIncludeStatus(localProject?.id ?? null);
  const manual = config?.carryOver ?? PROJECT_CONFIG_DEFAULTS.carryOver;
  const included = worktreeIncludeExtras(manual, includesOn(config), include);
  return {
    rows: [
      ...manual.map((e) => ({ path: e.path, tag: e.mode as string })),
      ...included.map((path) => ({ path, tag: "include" })),
    ],
    isPending,
  };
}

// The new worktree doesn't exist yet, so the primary checkout answers for it.
function useProvisionsPorts(localProject: Project | undefined): boolean {
  const { data: worktrees } = useWorktrees(localProject?.id ?? null);
  const primary = worktrees?.find((entry) => entry.isPrimary);
  const { data: active } = usePortPoolActive(
    localProject?.id ?? "",
    primary?.id,
  );
  return active === true;
}

// A project not here yet is cloned into a checkout nobody configured, so its
// create does nothing.
export function useCreatePlan(localProject: Project | undefined): CreatePlan {
  return {
    carryOverCount: useCarryOverRows(localProject).rows.length,
    setupCommand: useSetupScript(localProject),
    provisionsPorts: useProvisionsPorts(localProject),
  };
}
