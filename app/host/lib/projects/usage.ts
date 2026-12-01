import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Usage from "@shigomori/engine/Usage";
import { log } from "@shared/log";

const hasProjectId = Schema.is(
  Schema.Struct({ projectId: Schema.NonEmptyString }),
);

// Runs after roughly every action, so log a failing store once per app run.
let usageFailureLogged = false;

// Best-effort: a stats write never breaks the handler.
export const recordProjectActionUsage = (input: unknown) => {
  if (!hasProjectId(input)) return Effect.succeed(null);
  return Effect.flatMap(Usage.Usage, (usage) =>
    usage.record("project", input.projectId, ""),
  ).pipe(
    Effect.as(input.projectId),
    Effect.catchCause((cause) =>
      Effect.sync(() => {
        if (!usageFailureLogged) {
          usageFailureLogged = true;
          log.warn("[usage] project use log not recorded:", cause);
        }
        return null;
      }),
    ),
  );
};
