import type { MirrorSessionRaw } from "@shigomori/contracts/modules/mirror";
import * as Effect from "effect/Effect";
import type { MirrorEngine } from "../../host/mirror/MirrorEngine.ts";

type MirrorEndpoint = MirrorSessionRaw["local"];

const mirrorEndpoint = (
  fields: Partial<MirrorEndpoint> = {},
): MirrorEndpoint => ({
  connected: true,
  scanned: true,
  files: 0,
  problems: [],
  excludedProblems: 0,
  ...fields,
});

export const rawMirrorSession = (
  fields: Pick<MirrorSessionRaw, "session"> & Partial<MirrorSessionRaw>,
): MirrorSessionRaw => ({
  name: fields.session,
  labels: {},
  localRoot: "",
  deviceId: "",
  projectId: "",
  worktreeId: "",
  remoteRoot: "",
  localWorktreeId: "",
  paused: false,
  ignores: [],
  createdAt: 0,
  status: "watching",
  statusText: "",
  successfulCycles: 0,
  conflicts: [],
  excludedConflicts: 0,
  local: mirrorEndpoint(),
  remote: mirrorEndpoint(),
  ...fields,
});

const notHere = () => Effect.die(new Error("not in this check"));

// Its calls don't die. `impl` replaces what the check is about.
export const inertMirrorImpl = (
  impl: Partial<MirrorEngine["Service"]> = {},
): MirrorEngine["Service"] => ({
  status: Effect.succeed("running"),
  failure: Effect.succeed(undefined),
  sessions: Effect.succeed([]),
  fresh: Effect.succeed(true),
  create: notHere,
  recreate: notHere,
  terminate: notHere,
  pause: notHere,
  resume: notHere,
  gitStatus: () => undefined,
  refreshGit: () => Effect.succeed(undefined),
  copyHead: () => undefined,
  history: () => [],
  noteEvent: () => {},
  forgetHistory: () => {},
  moveHistory: () => {},
  leaveAccount: Effect.void,
  ...impl,
});

export function recordingMirror(
  impl: Partial<MirrorEngine["Service"]> = {},
  onCreate: (
    input: Parameters<MirrorEngine["Service"]["create"]>[0],
  ) => void = () => {},
) {
  const sessions = new Map<string, MirrorSessionRaw>();
  const terminated: string[] = [];
  let next = 0;
  return {
    terminated,
    impl: inertMirrorImpl({
      sessions: Effect.sync(() => [...sessions.values()]),
      create: (input) =>
        Effect.sync(() => {
          onCreate(input);
          next += 1;
          const session = `sync_fake${next}`;
          sessions.set(
            session,
            rawMirrorSession({
              session,
              name: input.name,
              labels: input.labels,
              localWorktreeId: input.localWorktreeId,
              localRoot: input.localRoot,
              deviceId: input.deviceId,
              projectId: input.projectId,
              worktreeId: input.worktreeId,
              remoteRoot: input.remoteRoot,
              ignores: [...input.ignores],
              createdAt: Date.now(),
              statusText: "Watching for changes",
              successfulCycles: 1,
            }),
          );
          return session;
        }),
      terminate: (session) =>
        Effect.sync(() => {
          terminated.push(session);
          sessions.delete(session);
        }),
      ...impl,
    }),
  };
}
