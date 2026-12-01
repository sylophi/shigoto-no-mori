import * as Schema from "effect/Schema";

// outdated: installed by another build, install again. trusted is set for a
// harness that runs a hook only once the user has trusted it (Codex).
const AgentHarnessStatusSchema = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  detected: Schema.Boolean,
  path: Schema.String,
  hooks: Schema.Literals(["installed", "outdated", "missing"]),
  trusted: Schema.optional(Schema.Boolean),
});
export type AgentHarnessStatus = typeof AgentHarnessStatusSchema.Type;

export const AgentHarnessStatusListSchema = Schema.Array(
  AgentHarnessStatusSchema,
);

export const SetAgentHooksPayloadSchema = Schema.Struct({
  harness: Schema.String,
  install: Schema.Boolean,
});
