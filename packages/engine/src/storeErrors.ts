// A store failure is a defect in the services, so the transports read it
// back here into words.
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

// Raised by a write to a store a data-folder move left behind.
export const MOVED = "sm-data-folder-moved";

const CATEGORIES = [
  "busy",
  "full",
  "read-only",
  "damaged",
  "unmigrated",
  "moved",
  "newer",
  "failed",
] as const;
type Category = (typeof CATEGORIES)[number];

export class StoreError extends Schema.TaggedError<StoreError>()("StoreError", {
  category: Schema.Literals(CATEGORIES),
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return storeWords[this.category];
  }

  get documentCode(): string {
    return `store-${this.category}`;
  }

  // Another version's store, which no repair and no permission opens.
  get otherVersion(): boolean {
    return this.category === "newer" || this.category === "unmigrated";
  }
}

const storeWords: Record<Category, string> = {
  busy: "The store is busy: the app or another command is writing to it. Try again in a moment.",
  full: "The store couldn't be written: the disk is full.",
  "read-only":
    "The store is read-only here. Check the data folder's permissions (the doctor says which).",
  damaged: "The store looks damaged. The doctor says what it can repair.",
  unmigrated:
    "This data folder is still v2's, and this version can't move it to v3. Install 3.22 and run it once to move the data, then update.",
  moved: "The data folder moved while this ran. Run it again.",
  newer: "It was made by a newer version of the app. Update the app.",
  failed: "Couldn't read or write the store.",
};

const textOf = (error: unknown): string => {
  const parts: string[] = [];
  let at: unknown = error;
  for (let depth = 0; at !== undefined && at !== null && depth < 4; depth++) {
    if (Predicate.hasProperty(at, "message")) parts.push(String(at.message));
    if (Predicate.hasProperty(at, "code")) parts.push(String(at.code));
    if (Predicate.hasProperty(at, "errstr")) parts.push(String(at.errstr));
    at = Predicate.hasProperty(at, "reason")
      ? at.reason
      : Predicate.hasProperty(at, "cause")
        ? at.cause
        : undefined;
  }
  return parts.join(" ");
};

const categoryOf = (error: unknown): Category => {
  if (
    Predicate.hasProperty(error, "reason") &&
    Predicate.isTagged(error.reason, "LockTimeoutError")
  ) {
    return "busy";
  }
  const said = textOf(error);
  if (said.includes(MOVED)) return "moved";
  if (/SQLITE_BUSY|SQLITE_LOCKED|database is locked/i.test(said)) return "busy";
  if (/SQLITE_FULL|disk is full|ENOSPC/i.test(said)) return "full";
  if (/SQLITE_READONLY|readonly database|read-only/i.test(said)) {
    return "read-only";
  }
  if (/SQLITE_CORRUPT|SQLITE_NOTADB|malformed|not a database/i.test(said)) {
    return "damaged";
  }
  return "failed";
};

export const storeErrorOf = (error: unknown): StoreError | undefined => {
  if (error instanceof StoreError) return error;
  if (Predicate.isTagged(error, "SqlError")) {
    return new StoreError({ category: categoryOf(error), cause: error });
  }
  return Predicate.isTagged(error, "MigrationError") &&
    Predicate.hasProperty(error, "cause")
    ? storeErrorOf(error.cause)
    : undefined;
};
