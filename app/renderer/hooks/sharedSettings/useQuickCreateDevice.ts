// Keyed by repo identity, so the pick made on one device holds on all.
// Undefined falls back to the first live device, this machine first.
import { sharedSettingKeys } from "@shigomori/contracts/sharedSettings";
import {
  useSetSharedSetting,
  useSharedStringSetting,
} from "./useSharedSettings";

export function useQuickCreateDeviceId(
  identity: string | null | undefined,
): string | undefined {
  return useSharedStringSetting(
    identity == null
      ? undefined
      : sharedSettingKeys.quickCreateDevice(identity),
  );
}

// A no-op for an identity-less project, which has only one checkout.
export function useSetQuickCreateDevice(identity: string | null | undefined) {
  return useSetSharedSetting(
    identity == null
      ? undefined
      : sharedSettingKeys.quickCreateDevice(identity),
    "Couldn't save the create device",
  );
}
