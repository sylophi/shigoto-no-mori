import * as PlatformError from "effect/PlatformError";
import * as Predicate from "effect/Predicate";
import { CheckoutUnfinished, HookFailed } from "./CloneCheckout.ts";
import * as Git from "./Git.ts";
import * as GitHub from "./GitHub.ts";
import { NoScriptShell } from "./shells/documents.ts";
import { storeErrorOf } from "./storeErrors.ts";
import { errorMessageOf } from "@shigomori/contracts/errors";

export type ErrorDocument = {
  readonly error: string;
  readonly code?: string;
  readonly hint?: string;
};

export const messageOf = (error: unknown): string => {
  if (error instanceof Git.GitCommandError) return gitWordsOf(error);
  const store = storeErrorOf(error);
  if (store !== undefined) return store.message;
  if (error instanceof GitHub.GitHubCliError) {
    return GitHub.commandMessageOf(error);
  }
  if (error instanceof HookFailed) {
    return `post-checkout hook: ${messageOf(error.cause)}`;
  }
  if (error instanceof CheckoutUnfinished) return messageOf(error.cause);
  return errorMessageOf(error);
};

export const clauseOf = (error: unknown): string =>
  messageOf(error)
    .trimEnd()
    .replace(/[.!?]$/, "");

const gitWordsOf = (error: Git.GitCommandError): string => {
  if (error.exitCode !== null) return Git.stderrOf(error);
  const cause = error.cause;
  if (cause instanceof NoScriptShell) return cause.message;
  if (
    !(cause instanceof PlatformError.PlatformError) ||
    !Predicate.isTagged(cause.reason, "NotFound")
  ) {
    return "git did not finish.";
  }
  // The spawn checks the folder it runs in first: a worktree deleted
  // under the app fails there, before git is looked for.
  return cause.reason.module === "ChildProcess"
    ? "git is not installed."
    : `${String(cause.reason.pathOrDescriptor)} is not there anymore.`;
};

export const codeOf = (error: unknown): string | undefined => {
  const store = storeErrorOf(error);
  if (store !== undefined) return store.documentCode;
  return Predicate.hasProperty(error, "documentCode") &&
    typeof error.documentCode === "string"
    ? error.documentCode
    : undefined;
};

export const isUsage = (error: unknown): boolean =>
  Predicate.hasProperty(error, "usage") && error.usage === true;

export const errorDocument = (error: unknown): ErrorDocument => {
  const code = codeOf(error);
  const hint = hintOf(error);
  return {
    error: messageOf(error),
    ...(code === undefined ? {} : { code }),
    ...(hint === undefined ? {} : { hint }),
  };
};

// The first sentence's words may end in another program's own (gh's).
export const sentences = (first: string, second: string): string => {
  const words = first.trimEnd();
  return `${words}${/[.!?]$/.test(words) ? "" : "."} ${second}`;
};

export const withHint = (error: string, hint?: string): string =>
  hint === undefined ? error : sentences(error, hint);

const hintOf = (error: unknown): string | undefined =>
  Predicate.hasProperty(error, "flagHint") && typeof error.flagHint === "string"
    ? error.flagHint
    : undefined;
