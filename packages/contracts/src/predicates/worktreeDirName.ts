// What Windows can't hold in a name goes on every OS, so a branch gets the
// same folder everywhere. An empty result means fall back to a picked name.

const PATH_SEPARATOR = /[/\\:<>"|?*]/g;
// oxlint-disable-next-line no-control-regex -- intentional: strips control bytes
const CONTROL_CHARS = /[\x00-\x1f\x7f]/g;
// The CLI matches its keywords case-insensitively.
const RESERVED_NAMES = new Set([".", "..", "root", "primary"]);
// The mirror holds back the same list (file-sync/names_windows.go).
const DEVICE_NAME =
  /^(con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³]) *(\.|$)/i;

export function sanitizeBranchForPath(branch: string): string {
  const slashed = branch
    .replace(PATH_SEPARATOR, "-")
    .replace(CONTROL_CHARS, "");
  // Not JS's `\s`, which would trim Unicode spaces too: a branch keeps the
  // folder name its existing worktrees have. Windows drops a trailing dot.
  const trimmed = slashed.replace(/^[.\t\n\f\r -]+|[.\t\n\f\r -]+$/g, "");
  if (
    !trimmed ||
    RESERVED_NAMES.has(trimmed.toLowerCase()) ||
    DEVICE_NAME.test(trimmed)
  ) {
    return "";
  }
  return trimmed;
}

// Valid exactly when sanitizing is a no-op: the live input filter lets
// through characters that combine into names this refuses.
export function isValidWorktreeDirName(name: string): boolean {
  return name.length > 0 && sanitizeBranchForPath(name) === name;
}

// Empty for a branch that sanitizes to nothing, which gets a generated name.
export function adoptedDirName(worktree: {
  readonly branch: string;
  readonly detached: boolean;
}): string {
  return worktree.detached
    ? worktree.branch
    : sanitizeBranchForPath(worktree.branch);
}
