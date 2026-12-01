import * as Effect from "effect/Effect";
import * as Flag from "effect/cli/Flag";
import { cwdInside } from "./here.ts";
import { note, Output, styles } from "./output.ts";

export const removeFlags = {
  force: Flag.Boolean("force").pipe(
    Flag.withAlias("f"),
    Flag.withDefault(false),
  ),
  keepBranch: Flag.Boolean("keep-branch").pipe(Flag.withDefault(false)),
  skipCleanup: Flag.Boolean("skip-cleanup").pipe(Flag.withDefault(false)),
};

// Empty when the shell stands elsewhere.
export const cdHintFor = (removedPath: string, projectPath: string) =>
  cwdInside(removedPath) ? projectPath : "";

export const cdNote = (what: string, path: string) =>
  Effect.flatMap(Effect.service(Output), ({ stderrColor }) =>
    note(
      styles(stderrColor).dim(
        `note: your shell is inside ${what}. Run \`cd ${path}\``,
      ),
    ),
  );
