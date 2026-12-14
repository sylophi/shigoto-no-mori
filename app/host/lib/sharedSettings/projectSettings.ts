// Matched by repo identity, so two checkouts of one repo here take the same
// settings too.
import type {
  ProjectRow,
  SharedSettingsDoc,
} from "@shigomori/contracts/schemas";
import {
  anyProjectSettingsSync,
  projectSettingsSnapshot,
  projectSettingsSync,
  sharedSettingKeys,
  syncedProjectSettingsPatch,
} from "@shigomori/contracts/sharedSettings";
import * as Git from "@shigomori/engine/Git";
import * as StoreChanges from "@shigomori/engine/StoreChanges";
import * as Effect from "effect/Effect";
import * as Latch from "effect/Latch";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as EngineConfig from "@shigomori/engine/Config";
import * as Identity from "@shigomori/engine/Identity";
import * as Registry from "@shigomori/engine/Registry";
import { findProject } from "../projects";
import * as SharedSettingsStore from "./store";

const syncedValues = (project: Registry.RegisteredProject) =>
  Effect.flatMap(EngineConfig.Config, (config) =>
    Effect.map(
      config.read(EngineConfig.projectScope(project)),
      EngineConfig.syncedProjectValues,
    ),
  );

export const switchSync = Effect.fnUntraced(function* (
  projectId: string,
  on: boolean,
) {
  const project = yield* findProject(projectId);
  const { identity } = yield* (yield* Identity.Identity).of(project.path);
  if (identity === null) return;
  const local = yield* syncedValues(project);
  const key = sharedSettingKeys.projectSettingsSync(identity);
  const doc = yield* SharedSettingsStore.set(key, on ? true : null);
  const sync = doc.entries[key];
  if (on && sync !== undefined) {
    yield* SharedSettingsStore.merge(
      projectSettingsSnapshot(identity, local, sync),
    );
  }
});

const level = Effect.fnUntraced(function* (
  row: ProjectRow,
  doc: SharedSettingsDoc,
) {
  if (row.identity === null || !row.pathExists) return;
  if (projectSettingsSync(doc, row.identity) === undefined) return;
  const project = yield* findProject(row.id);
  const local = yield* syncedValues(project);
  const { defaultBranch, ...patch } = syncedProjectSettingsPatch(
    doc,
    row.identity,
    local,
  );
  // One on a remote this checkout lacks keeps the one it has.
  const branchHere =
    defaultBranch !== undefined &&
    (yield* (yield* Git.Git).hasCommit(row.path, defaultBranch));
  const taken = branchHere ? { ...patch, defaultBranch } : patch;
  if (Object.keys(taken).length === 0) return;
  yield* (yield* EngineConfig.Config).patchProject(
    EngineConfig.projectScope(project),
    taken,
    { stamp: false },
  );
});

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const changes = yield* (yield* StoreChanges.StoreChanges).subscribe;
    const wake = yield* Latch.make(true);
    // Identities cost git a few runs each, so they are read again only when the
    // projects change.
    let relist = true;
    let rows: readonly ProjectRow[] = [];
    yield* changes.pipe(
      Stream.filter(
        (tables) => tables.has("projects") || tables.has("shared_settings"),
      ),
      Stream.runForEach((tables) =>
        Effect.sync(() => {
          if (tables.has("projects")) relist = true;
          wake.openUnsafe();
        }),
      ),
      Effect.forkScoped,
    );
    yield* Effect.forever(
      Effect.gen(function* () {
        yield* wake.await;
        yield* wake.close;
        const doc = yield* SharedSettingsStore.read;
        if (!anyProjectSettingsSync(doc)) return;
        if (relist) {
          rows = yield* Effect.flatMap(Registry.Registry, (registry) =>
            registry.rows({ icons: false }),
          );
          relist = false;
        }
        yield* Effect.forEach(
          rows,
          (row) =>
            level(row, doc).pipe(
              Effect.catchCause((cause) =>
                Effect.logWarning(
                  `[settings] couldn't level ${row.name}'s synced settings`,
                  cause,
                ),
              ),
            ),
          { concurrency: 4, discard: true },
        );
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning(
            "[settings] couldn't list the projects to level",
            cause,
          ),
        ),
      ),
    ).pipe(Effect.forkScoped);
  }),
);
