// `sm update` reaches the updater through the data dir, not the host's
// loopback, so it works while the host is down. The request is polled,
// not watched: under the worktrees' churn macOS's FSEvents drops events,
// which fs.watch passes over in silence.
import path from "node:path";
import * as Effect from "effect/Effect";
import * as FiberHandle from "effect/FiberHandle";
import * as FiberSet from "effect/FiberSet";
import * as FileSystem from "effect/FileSystem";
import type * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Semaphore from "effect/Semaphore";
import type * as Scope from "effect/Scope";
import type {
  UpdateHandoff,
  UpdaterState,
  UpdaterStatus,
} from "@shigomori/contracts/schemas";
import { UpdateRequestSchema } from "@shigomori/contracts/schemas";
import { errorMessageOf } from "@shigomori/contracts/errors";
import { updaterFiles } from "@shigomori/engine/Updater";
import { isPidAlive } from "@shigomori/engine/processes";
import { dataDir } from "@shared/paths";
import { readJson, writeJson } from "@shared/jsonFile";

const REQUEST_POLL_MS = 1000;

const files = () => updaterFiles(path, dataDir());

export type InstallOutcome = "installing" | "declined" | "nothing-staged";

export const makeBridge = (version: string) => {
  // setState can fire twice in one tick, and two racing writes could land
  // out of order, freezing the file on the older state.
  const publishing = Semaphore.makeUnsafe(1);

  let state: UpdaterState = { kind: "idle" };
  let handoff: UpdateHandoff | undefined;
  let released = false;
  let polling: FiberHandle.FiberHandle | null = null;

  // Reads what is current when the write gets its turn, so the last write
  // carries the latest state.
  const publish = publishing.withPermit(
    Effect.suspend(() => {
      if (released) return Effect.void;
      const status: UpdaterStatus = {
        pid: process.pid,
        appVersion: version,
        state,
        ...(handoff === undefined ? {} : { handoff }),
      };
      return Effect.ignore(writeJson(files().status, status));
    }),
  );

  const publishState = (next: UpdaterState) =>
    Effect.suspend(() => {
      state = next;
      return publish;
    });

  const noteHandoff = (next: UpdateHandoff) =>
    Effect.suspend(() => {
      handoff = next;
      return publish;
    });

  // A request is claimed by renaming it aside before it is read, so a fresh
  // one landing mid-read isn't deleted unread. Only a request for this app,
  // from a CLI still waiting on it, is acted on: a leftover would restart
  // the app out of nowhere.
  const serve = ({
    install,
    failed,
  }: {
    readonly install: () => Promise<InstallOutcome>;
    readonly failed: (error: unknown) => void;
  }): Effect.Effect<
    void,
    never,
    FileSystem.FileSystem | Path.Path | Scope.Scope
  > =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const installs = yield* FiberSet.make();
      const consumingPath = () => files().request + ".consuming";
      const claim = Effect.gen(function* () {
        const claimed = yield* fs.rename(files().request, consumingPath()).pipe(
          Effect.as(true),
          Effect.catchReason("PlatformError", "NotFound", () =>
            Effect.succeed(false),
          ),
        );
        if (!claimed) return null;
        const request = yield* readJson(
          consumingPath(),
          UpdateRequestSchema,
        ).pipe(Effect.orElseSucceed(() => null));
        yield* Effect.ignore(fs.remove(consumingPath(), { force: true }));
        return request;
      });
      // Uninterruptible: a stop waits rather than leave a request taken and
      // never acted on.
      const consume = Effect.gen(function* () {
        const request = yield* claim;
        if (
          request === null ||
          request.appPid !== process.pid ||
          !isPidAlive(request.requesterPid)
        ) {
          return;
        }
        const { id } = request;
        yield* noteHandoff({ id, outcome: "claimed" });
        yield* FiberSet.run(
          installs,
          Effect.tryPromise(install).pipe(
            Effect.matchEffect({
              onSuccess: (outcome) => noteHandoff({ id, outcome }),
              onFailure: (error) =>
                noteHandoff({
                  id,
                  outcome: "failed",
                  message: errorMessageOf(error.cause),
                }),
            }),
          ),
        );
      }).pipe(
        Effect.uninterruptible,
        Effect.catch((error) => Effect.sync(() => failed(error))),
      );
      polling = yield* FiberHandle.make();
      yield* FiberHandle.run(
        polling,
        consume.pipe(Effect.repeat(Schedule.spaced(REQUEST_POLL_MS))),
      );
    });

  // Before the data-folder move renames the data dir. The post-move relaunch
  // starts a fresh bridge.
  const release = (): Promise<void> =>
    Effect.runPromise(
      Effect.gen(function* () {
        yield* publishing.withPermit(
          Effect.sync(() => {
            released = true;
          }),
        );
        if (polling !== null) yield* FiberHandle.clear(polling);
        polling = null;
      }),
    );

  return { publishState, serve, release };
};
