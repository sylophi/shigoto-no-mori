import * as Schema from "effect/Schema";

export class NoScriptShell extends Schema.TaggedError<NoScriptShell>()(
  "NoScriptShell",
  {
    gitRoot: Schema.optional(Schema.String),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return this.gitRoot === undefined
      ? "No git on PATH, so no Git Bash for scripts to run in. Install Git for Windows."
      : `git found, no bash beside it in ${this.gitRoot}. Scripts run in the Git Bash that comes with Git for Windows.`;
  }
}
