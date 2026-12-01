import { isMintedDeviceId } from "@shigomori/contracts/hubProtocol";
import { readStored, writeStored } from "@/lib/localStorage";

const DEVICE_ID_KEY = "sm.web.deviceId";

function isValidDeviceId(value: string | null): value is string {
  return value !== null && isMintedDeviceId(value);
}

export function readWebDeviceId(): string | null {
  const found = readStored(DEVICE_ID_KEY);
  return isValidDeviceId(found) ? found : null;
}

export function getWebDeviceId(): string {
  const found = readWebDeviceId();
  if (found !== null) return found;
  const minted = crypto.randomUUID();
  writeStored(DEVICE_ID_KEY, minted);
  return minted;
}

// Restores a cleared id with raw setItem so storage write failures abort
// enrollment.
export function keepWebDeviceId(id: string): void {
  const stored = readWebDeviceId();
  if (stored === null) {
    localStorage.setItem(DEVICE_ID_KEY, id);
  } else if (stored !== id) {
    throw new Error(
      "Another tab of this browser changed its device. Reload this tab, then sign in.",
    );
  }
}
