// Keyed by the project's group key so the pick holds on every device. A mode
// this build doesn't know reads as name order.
import * as Schema from "effect/Schema";
import {
  type SharedSettingsDoc,
  type WorktreeSortMode,
  WorktreeSortModeSchema,
} from "@shigomori/contracts/schemas";
import {
  sharedSettingKeys,
  worktreeSortValues,
} from "@shigomori/contracts/sharedSettings";
import {
  useSetSharedSetting,
  useSharedSettingsView,
} from "./useSharedSettings";

// Only the sorts, so a move of any other setting re-renders nobody.
const isWorktreeSortMode = Schema.is(WorktreeSortModeSchema);
function sortModes(doc: SharedSettingsDoc): Record<string, WorktreeSortMode> {
  const modes: Record<string, WorktreeSortMode> = {};
  for (const [groupKey, value] of worktreeSortValues(doc)) {
    if (isWorktreeSortMode(value)) modes[groupKey] = value;
  }
  return modes;
}

export function useWorktreeSorts(): (groupKey: string) => WorktreeSortMode {
  const sorts = useSharedSettingsView(sortModes);
  return (groupKey) => sorts?.[groupKey] ?? "name";
}

export function useSetWorktreeSort(groupKey: string) {
  return useSetSharedSetting(
    sharedSettingKeys.worktreeSort(groupKey),
    "Couldn't save the worktree sort",
  );
}
