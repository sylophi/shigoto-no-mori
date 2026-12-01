import * as Schema from "effect/Schema";

export const TerrierReadinessSchema = Schema.Struct({
  installed: Schema.Boolean,
  readable: Schema.Boolean,
});
export type TerrierReadiness = typeof TerrierReadinessSchema.Type;
