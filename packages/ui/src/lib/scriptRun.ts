import type { CleanupError } from "@shigomori/contracts/schemas";

type RunStatus = "idle" | "starting" | "running" | "exited" | "errored";

export interface ScriptRunState {
  runId: string | null;
  status: RunStatus;
  // The output is a log beside the snapshot, since a render per PTY read would
  // be the hot path.
  hasOutput: boolean;
  // False for lifecycle scripts the engine ran, which share the events but have
  // nothing to type into.
  interactive: boolean;
  exitCode: number | null;
  startedAt: number | null;
  endedAt: number | null;
  cancelling: boolean;
}

// "failed" is a run that ended badly while its page was not open.
export type ScriptActivityKind = "setup" | "teardown" | "package" | "failed";

export function cleanupFailedNote(error: CleanupError): string {
  const script = error.phase === "teardown" ? "Teardown" : "Port-pool release";
  return `${script} didn't complete cleanly (exit ${error.exitCode ?? "errored"}).`;
}
