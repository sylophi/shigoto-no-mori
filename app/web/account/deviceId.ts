import { isMintedDeviceId } from "@shigomori/contracts/hubProtocol";
import { readKey, writeKey, type KeyValueStorage } from "../lib/kvStorage";

const DEVICE_ID_KEY = "sm.web.deviceId";

function isValidDeviceId(value: string | null): value is string {
  return value !== null && isMintedDeviceId(value);
}

export function readWebDeviceId(storage: KeyValueStorage): string | null {
  const found = readKey(storage, DEVICE_ID_KEY);
  return isValidDeviceId(found) ? found : null;
}

export function getWebDeviceId(storage: KeyValueStorage): string {
  const found = readWebDeviceId(storage);
  if (found !== null) return found;
  const minted = crypto.randomUUID();
  writeKey(storage, DEVICE_ID_KEY, minted);
  return minted;
}

// Restores a cleared id with raw setItem so storage write failures abort
// enrollment.
export function keepWebDeviceId(storage: KeyValueStorage, id: string): void {
  const stored = readWebDeviceId(storage);
  if (stored === null) {
    storage.setItem(DEVICE_ID_KEY, id);
  } else if (stored !== id) {
    throw new Error(
      "Another tab of this browser changed its device. Reload this tab, then sign in.",
    );
  }
}
