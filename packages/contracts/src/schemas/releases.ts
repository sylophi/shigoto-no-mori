import * as Schema from "effect/Schema";

// `version` is the tag without its leading "v". `notes` is the release body
// as written (markdown, with the odd raw <img>).
export const ReleaseSchema = Schema.Struct({
  version: Schema.String,
  notes: Schema.String,
  // ISO 8601, or null for a release GitHub gave no date.
  publishedAt: Schema.NullOr(Schema.String),
  prerelease: Schema.Boolean,
  url: Schema.String,
});
export type Release = typeof ReleaseSchema.Type;
