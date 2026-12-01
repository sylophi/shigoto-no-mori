// Synchronous because it runs at boot before safeStorage touches the keychain.
import * as Predicate from "effect/Predicate";
import { execFileSync } from "node:child_process";

// security exits with OSStatus mod 256: errSecItemNotFound (-25300) is 44.
const ITEM_NOT_FOUND_EXIT = 44;

const SECURITY_TIMEOUT_MS = 3_000;

export function deleteGenericPassword(
  service: string,
  account: string,
): "deleted" | "missing" {
  try {
    execFileSync(
      "/usr/bin/security",
      ["delete-generic-password", "-s", service, "-a", account],
      { stdio: ["ignore", "ignore", "pipe"], timeout: SECURITY_TIMEOUT_MS },
    );
    return "deleted";
  } catch (error) {
    if (
      Predicate.hasProperty(error, "status") &&
      error.status === ITEM_NOT_FOUND_EXIT
    ) {
      return "missing";
    }
    throw error;
  }
}
