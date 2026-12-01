// Keyed by repo identity, not a project file: the two ends of a pull are
// different devices, so a preset kept in either would hold for half the
// pulls.
import { notifyError } from "@/lib/toast";
import {
  type LeaveOutPreset,
  leaveOutPresetValue,
  parseLeaveOutPreset,
  sharedSettingKeys,
} from "@shigomori/contracts/sharedSettings";
import {
  useSetSharedSetting,
  useSharedStringSetting,
} from "./useSharedSettings";

function keyFor(identity: string | null | undefined): string | undefined {
  return identity == null
    ? undefined
    : sharedSettingKeys.leaveOutPreset(identity);
}

export function useLeaveOutPreset(
  identity: string | null | undefined,
): LeaveOutPreset {
  return parseLeaveOutPreset(useSharedStringSetting(keyFor(identity)));
}

// The whole rule is one value, which holds only so many paths: a rule past
// that is refused out loud rather than cut short.
export function useSaveLeaveOutPreset(identity: string | null | undefined) {
  const set = useSetSharedSetting(
    keyFor(identity),
    "Couldn't save the leave-out default",
  );
  return (next: LeaveOutPreset, onFailed?: () => void): boolean => {
    const value = leaveOutPresetValue(next);
    if (value === null) {
      notifyError(
        "Too many paths for a project default",
        "Pick a parent folder instead, or remove a few.",
      );
      return false;
    }
    set(value, onFailed);
    return true;
  };
}
