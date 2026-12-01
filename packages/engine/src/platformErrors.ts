import type * as PlatformError from "effect/PlatformError";
import * as Predicate from "effect/Predicate";

export const isNotFound = (error: PlatformError.PlatformError) =>
  Predicate.isTagged(error.reason, "NotFound");

// A missing cwd fails a different check of the spawn.
export const isMissingProgram = (error: PlatformError.PlatformError) =>
  isNotFound(error) && error.reason.module === "ChildProcess";

// Missing, or a parent on the way is a file.
export const isAbsent = (error: PlatformError.PlatformError) =>
  isNotFound(error) ||
  (Predicate.hasProperty(error.cause, "code") &&
    error.cause.code === "ENOTDIR");

const REASONS: Partial<Record<string, PlatformError.SystemErrorTag>> = {
  ENOENT: "NotFound",
  EACCES: "PermissionDenied",
  EEXIST: "AlreadyExists",
  EISDIR: "BadResource",
  ENOTDIR: "BadResource",
  EBUSY: "Busy",
  ELOOP: "BadResource",
};

export const reasonOf = (cause: unknown): PlatformError.SystemErrorTag =>
  REASONS[Predicate.hasProperty(cause, "code") ? String(cause.code) : ""] ??
  "Unknown";

const ERRNO_TEXT: Record<string, string> = {
  ENOENT: "no such file or directory",
  EACCES: "permission denied",
  EPERM: "operation not permitted",
  ENOTDIR: "not a directory",
  ENOSPC: "no space left on device",
  EROFS: "read-only file system",
  EISDIR: "is a directory",
  ELOOP: "too many levels of symbolic links",
  ENOTEMPTY: "directory not empty",
  EEXIST: "file exists",
  EXDEV: "cross-device link",
  EBUSY: "device or resource busy",
};

// An errno the table doesn't word keeps the system's own message: the
// platform's "Unknown" says nothing of it.
export const errnoWords = (cause: unknown, fallback: string) => {
  const code = Predicate.hasProperty(cause, "code") ? String(cause.code) : "";
  if (code === "") return fallback;
  return (
    ERRNO_TEXT[code] ?? (cause instanceof Error ? cause.message : fallback)
  );
};

export const errnoText = (error: PlatformError.PlatformError) =>
  errnoWords(error.cause, error.message);
