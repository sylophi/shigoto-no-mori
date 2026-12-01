import * as Schema from "effect/Schema";

export const ProjectScopedPayloadSchema = Schema.Struct({
  projectId: Schema.NonEmptyString,
});

export const WorktreeScopedPayloadSchema = Schema.Struct({
  ...ProjectScopedPayloadSchema.fields,
  worktreeId: Schema.NonEmptyString,
});

export const PathPayloadSchema = Schema.Struct({
  path: Schema.NonEmptyString,
});
