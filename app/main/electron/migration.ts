import { migrationContract } from "@shigomori/contracts/modules/migration";
import {
  type MigrationProgress,
  migrationShows,
} from "@shigomori/contracts/schemas/migration";
import * as Effect from "effect/Effect";
import { host, type HostFailure, restartParkedHost } from "../hostProcess";
import { broadcastAll } from "../ipc/register";
import { noteMigrating } from "./windows";

let latest: MigrationProgress | null = null;
let continued = false;

const tell = (progress: MigrationProgress | null) => {
  latest = progress;
  noteMigrating(progress !== null && migrationShows(progress));
  broadcastAll(migrationContract, "changed", progress);
};

// Ignore empty startup reports from a restarted host once a plan is known.
export function noteMigration(progress: MigrationProgress): void {
  if (continued || (!progress.planned && latest?.planned === true)) return;
  tell(progress);
}

export function migrationFailed(failure: HostFailure): boolean {
  if (continued || latest?.import == null || latest.import.state === "done") {
    return false;
  }
  tell({
    ...latest,
    import: {
      state: "stuck",
      reason: failure.store?.report ?? failure.message,
    },
  });
  return true;
}

export const currentMigration = (): MigrationProgress | null => latest;

export function continueMigration(): void {
  continued = true;
  tell(null);
}

export const retryMigration = (): Promise<void> =>
  latest?.import?.state === "stuck"
    ? restartParkedHost()
    : Effect.runPromise(host().migrationRetry());
