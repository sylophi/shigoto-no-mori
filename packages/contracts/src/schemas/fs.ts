import * as Schema from "effect/Schema";

// Defaults to the "Add a project" wording.
export const PickFolderPayloadSchema = Schema.UndefinedOr(
  Schema.Struct({
    title: Schema.optional(Schema.NonEmptyString),
    buttonLabel: Schema.optional(Schema.NonEmptyString),
    // macOS shows this above the file browser (`title` has been ignored
    // on open panels since 10.11). Other platforms ignore it harmlessly.
    message: Schema.optional(Schema.NonEmptyString),
    // Where the panel opens. Defaults to the home folder.
    defaultPath: Schema.optional(Schema.NonEmptyString),
  }),
);

const DirectoryEntrySchema = Schema.Struct({
  name: Schema.String,
  isGitRepo: Schema.Boolean,
});

export const DirectoryListingSchema = Schema.Struct({
  path: Schema.String,
  entries: Schema.Array(DirectoryEntrySchema),
});

export type DirectoryListing = typeof DirectoryListingSchema.Type;

export const VolumeSchema = Schema.Struct({
  name: Schema.String,
  path: Schema.String,
});

export type Volume = typeof VolumeSchema.Type;
