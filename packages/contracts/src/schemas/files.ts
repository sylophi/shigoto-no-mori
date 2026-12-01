import * as Schema from "effect/Schema";
import { RepoRelPathSchema } from "./changes.ts";
import { WorktreeScopedPayloadSchema } from "./payloads.ts";
import { strict } from "./strict.ts";

// Past this a file is a log, a bundle or a dump, not worth holding in
// memory on both ends of the wire.
export const WORKTREE_FILE_MAX_BYTES = 1024 * 1024;

// A short screen recording is already a few megabytes. It crosses as base64
// in one frame, which LINK_MAX_FRAME_BYTES is sized for.
export const WORKTREE_MEDIA_MAX_BYTES = 16 * 1024 * 1024;

export const ReadWorktreeFilePayloadSchema = Schema.Struct({
  ...WorktreeScopedPayloadSchema.fields,
  path: RepoRelPathSchema,
});

// Only a full id (every patch the host makes carries `--full-index`), so a
// read names the exact blob a patch showed.
const FULL_OBJECT_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

export const ReadBlobPayloadSchema = Schema.Struct({
  ...WorktreeScopedPayloadSchema.fields,
  oid: Schema.String.check(Schema.isPattern(FULL_OBJECT_ID)),
  path: RepoRelPathSchema,
});

// Whether a patch names a blob in full, which only git's own patch does
// (`gh pr diff` abbreviates), so its side can be read.
export const isFullObjectId = (oid: string): boolean =>
  FULL_OBJECT_ID.test(oid);

// A path that went away between the listing and the read says so rather
// than failing the query.
export const WorktreeFileSchema = Schema.Union([
  strict(
    Schema.Struct({
      kind: Schema.Literal("text"),
      contents: Schema.String,
      size: Schema.Natural,
    }),
  ),
  strict(
    Schema.Struct({
      kind: Schema.Literal("media"),
      mime: Schema.String,
      base64: Schema.String,
      size: Schema.Natural,
    }),
  ),
  strict(
    Schema.Struct({ kind: Schema.Literal("binary"), size: Schema.Natural }),
  ),
  strict(
    Schema.Struct({ kind: Schema.Literal("tooLarge"), size: Schema.Natural }),
  ),
  strict(Schema.Struct({ kind: Schema.Literal("missing") })),
]);
export type WorktreeFile = typeof WorktreeFileSchema.Type;
