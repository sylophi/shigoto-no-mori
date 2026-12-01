// macOS ties keychain item ACLs to the creating binary's signing identity, so
// an ad-hoc build's item prompts every time a Developer-ID build reads it.
// Deleting it once lets the signed app recreate it.

export const SAFE_STORAGE_OWNED_MARKER = "safe-storage.owned";

// Matches Electron safeStorage's exact keychain naming.
export function safeStorageItemNames(appName: string): {
  service: string;
  account: string;
} {
  return { service: `${appName} Safe Storage`, account: `${appName} Key` };
}

export type ResetIo = {
  hasMarker(): boolean;
  writeMarker(): void;
  deleteItem(): "deleted" | "missing";
};

// Loop because security deletes only the first match across the keychain search
// list.
const MAX_DELETIONS = 8;

export type ResetOutcome = "owned" | "deleted" | "missing";

export function resetSafeStorageOnce(io: ResetIo): ResetOutcome {
  if (io.hasMarker()) return "owned";
  let deleted = 0;
  while (io.deleteItem() === "deleted") {
    deleted += 1;
    if (deleted >= MAX_DELETIONS) break;
  }
  io.writeMarker();
  return deleted > 0 ? "deleted" : "missing";
}
