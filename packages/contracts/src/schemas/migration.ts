import * as Schema from "effect/Schema";

const MigrationStepStateSchema = Schema.Literals([
  "waiting",
  "running",
  "done",
  "stuck",
]);

const StuckWorktreeSchema = Schema.Struct({
  name: Schema.String,
  reason: Schema.String,
});

const WorktreeMoveStepSchema = Schema.Struct({
  state: MigrationStepStateSchema,
  moved: Schema.Finite,
  total: Schema.Finite,
  current: Schema.NullOr(Schema.String),
  stuck: Schema.Array(StuckWorktreeSchema),
});
export type WorktreeMoveStep = typeof WorktreeMoveStepSchema.Type;

const ImportStepSchema = Schema.Struct({
  state: MigrationStepStateSchema,
  reason: Schema.optional(Schema.String),
});

// A step it doesn't owe is null. Until `planned` it is still finding out,
// and a start that owes nothing reads planned with both null.
export const MigrationSchema = Schema.Struct({
  planned: Schema.Boolean,
  import: Schema.NullOr(ImportStepSchema),
  worktrees: Schema.NullOr(WorktreeMoveStepSchema),
});
export type MigrationProgress = typeof MigrationSchema.Type;

export const migrationOwed = (migration: MigrationProgress): boolean =>
  migration.planned &&
  (migration.import !== null || migration.worktrees !== null);

// One that finished clean opens the app with no page.
export const migrationShows = (migration: MigrationProgress): boolean =>
  migrationOwed(migration) &&
  [migration.import, migration.worktrees].some(
    (step) => step !== null && step.state !== "done",
  );
