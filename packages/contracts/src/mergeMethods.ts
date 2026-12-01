import {
  MergeMethodSchema,
  type MergeMethod,
  type RepoMergeConfig,
} from "./schemas/pullRequest.ts";

// Methods in MergeMethodSchema's order.
export interface MergeSettings {
  readonly allowed: ReadonlyArray<MergeMethod>;
  readonly autoMerge: boolean;
}

// Unreadable config allows every method, so a merge isn't blocked by missing
// data, and no auto-merge, which GitHub refuses where the repo doesn't allow
// it.
export function mergeSettingsOf(config: RepoMergeConfig | null): MergeSettings {
  if (config === null) {
    return { allowed: MergeMethodSchema.literals, autoMerge: false };
  }
  return {
    allowed: MergeMethodSchema.literals.filter((method) => config[method]),
    autoMerge: config.autoMerge,
  };
}

export function pickMergeMethod(
  allowed: ReadonlyArray<MergeMethod>,
  last: unknown,
): MergeMethod | null {
  return allowed.find((method) => method === last) ?? allowed[0] ?? null;
}

export const autoMergeArms = (status: string | undefined) =>
  status === "BLOCKED" || status === "BEHIND";
