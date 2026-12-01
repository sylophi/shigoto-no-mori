import * as Schema from "effect/Schema";
import type { CheckoutConfig } from "../gitIndex.ts";

export type CloneReport = {
  readonly cloned: number;
  readonly written: number;
  readonly hashed: number;
};

// The worktree is then checked out by git.
export class CloneFailed extends Schema.TaggedError<CloneFailed>()(
  "CloneFailed",
  {
    reason: Schema.Literals([
      "index-changed",
      "attributes-changed",
      "unknown-format",
      "refused-path",
      "read",
      "clone",
      "write",
    ]),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    switch (this.reason) {
      case "index-changed":
        return "source index changed while it was read";
      case "attributes-changed":
        return "attributes changed while cloning";
      case "unknown-format":
        return "unknown object format";
      case "refused-path":
        return "the tree has a path git refuses";
      case "read":
        return "couldn't read the source";
      case "clone":
        return "couldn't clone the files";
      case "write":
        return "couldn't write the index";
    }
  }
}

// The caller undoes the add, as git does when its own checkout fails.
export class CheckoutUnfinished extends Schema.TaggedError<CheckoutUnfinished>()(
  "CheckoutUnfinished",
  { path: Schema.String, cause: Schema.Defect() },
) {
  override get message(): string {
    return `Couldn't check out ${this.path}.`;
  }
}

// As `git worktree add` reports one: the worktree stays.
export class HookFailed extends Schema.TaggedError<HookFailed>()("HookFailed", {
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return "The post-checkout hook failed.";
  }
}

export const LEFT_TO_GIT = new Set(["ENOENT", "ENOTDIR", "EACCES", "EPERM"]);

type Conversions = {
  readonly attr: string;
  readonly sourceAttr: string;
  readonly config: CheckoutConfig;
  readonly sourceConfig: CheckoutConfig;
};

export const sameConversions = (a: Conversions, b: Conversions) =>
  a.attr === b.attr &&
  a.sourceAttr === b.sourceAttr &&
  JSON.stringify(a.config) === JSON.stringify(b.config) &&
  JSON.stringify(a.sourceConfig) === JSON.stringify(b.sourceConfig);

export const RECORDS_PER_STATEMENT = 1000;
