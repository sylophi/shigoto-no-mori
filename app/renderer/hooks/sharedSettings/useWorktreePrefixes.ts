import type { WorktreePrefixList } from "@shigomori/ui/views/settings/WorktreePrefixesSectionView.tsx";
import { notifyError } from "@/lib/toast";
import {
  parseWorktreePrefixes,
  sharedSettingKeys,
  worktreePrefixesValue,
} from "@shigomori/contracts/sharedSettings";
import {
  useSetSharedSetting,
  useSharedStringSetting,
} from "./useSharedSettings";

const KEYS: Record<WorktreePrefixList, string> = {
  hidden: sharedSettingKeys.hiddenWorktreePrefixes,
  grouped: sharedSettingKeys.groupedWorktreePrefixes,
};

export function useWorktreePrefixes(list: WorktreePrefixList): string[] {
  return parseWorktreePrefixes(useSharedStringSetting(KEYS[list]));
}

// The whole list is one value, which holds only so much: a list past that
// is refused out loud rather than cut short. Null when refused.
export function useSaveWorktreePrefixes(list: WorktreePrefixList) {
  const set = useSetSharedSetting(
    KEYS[list],
    `Couldn't save the ${list} prefixes`,
  );
  return (
    prefixes: readonly string[],
    onFailed?: () => void,
  ): string[] | null => {
    const value = worktreePrefixesValue(prefixes);
    if (value === null) {
      notifyError(
        "The prefix list is too long",
        "Shorten or remove a prefix to add another.",
      );
      return null;
    }
    set(value === "" ? null : value, onFailed);
    return parseWorktreePrefixes(value);
  };
}
