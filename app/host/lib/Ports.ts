import { findExecutable } from "@shigomori/engine/executables";
import * as EngineConfig from "@shigomori/engine/Config";
import * as Worktrees from "@shigomori/engine/Worktrees";
import { type WorktreePort } from "@shigomori/contracts/schemas";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { mergeWorktreePorts } from "@shared/ports/mergeWorktreePorts";
import type * as Engine from "./Engine";
import { isLoopbackPortListening } from "./net";
import { findProject, findWorktreeIdentity } from "./projects";
import { keptAnswer, keptAnswers } from "@shigomori/engine/keptAnswers";
import * as WorktreeData from "@shigomori/engine/WorktreeData";

interface Worktree {
  readonly projectId: string;
  readonly worktreeId: string;
}

export class Ports extends Context.Service<
  Ports,
  {
    readonly list: (worktree: Worktree) => Effect.Effect<WorktreePort[]>;
    readonly portPoolInstalled: Effect.Effect<boolean>;
    readonly portPoolActive: (worktree: Worktree) => Effect.Effect<boolean>;
  }
>()("sm/host/Ports") {}

const INSTALLED_TTL = Duration.seconds(30);
// A worktree's path is fixed for its id (the id is a hash of the path), so it
// is safe to hold.
const IDENTITY_TTL = Duration.minutes(1);
// Shared across every open list, and short enough that a fresh provision still
// shows.
const POOL_TTL = Duration.seconds(10);

// A loopback dial answers in microseconds either way. The deadline only matters
// for a wedged listener.
const PROBE_TIMEOUT_MS = 400;

function worktreeKey(projectId: string, worktreeId: string): string {
  return `${projectId}:${worktreeId}`;
}

function parseWorktreeKey(key: string): {
  projectId: string;
  worktreeId: string;
} {
  const [projectId, worktreeId, ...extra] = key.split(":");
  if (projectId === undefined || worktreeId === undefined || extra.length > 0) {
    throw new Error(`worktree key ${key} is not projectId:worktreeId`);
  }
  return { projectId, worktreeId };
}

const make = Effect.gen(function* () {
  // A failed read is a defect: the list has no failure of its own.
  const engine = yield* Effect.context<Engine.Services>();
  const read = <A, E>(effect: Effect.Effect<A, E, Engine.Services>) =>
    effect.pipe(Effect.provide(engine), Effect.orDie);

  const installed = yield* keptAnswer(
    findExecutable("port-pool").pipe(Effect.map(Option.isSome)),
    INSTALLED_TTL,
  );

  const identities = yield* keptAnswers((key: string) => {
    const { projectId, worktreeId } = parseWorktreeKey(key);
    return findWorktreeIdentity(projectId, worktreeId).pipe(
      Effect.provide(engine),
    );
  }, IDENTITY_TTL);
  const identityOf = (worktree: Worktree) =>
    identities.get(worktreeKey(worktree.projectId, worktree.worktreeId)).pipe(
      Effect.asSome,
      Effect.catchTag("UnknownWorktreeError", () => Effect.succeedNone),
      Effect.orDie,
    );

  const poolPorts = yield* keptAnswers(
    (dir: string) =>
      read(
        Effect.flatMap(Worktrees.Worktrees, (worktrees) =>
          worktrees.poolPorts(dir),
        ),
      ).pipe(
        Effect.map(({ config, ports }) =>
          config.portNames.flatMap((name) =>
            ports
              .filter((port) => port.name === name)
              .map(({ port }) => ({ name, port })),
          ),
        ),
      ),
    POOL_TTL,
  );

  // The toggle first, before anything forks git.
  const active = Effect.fn("Ports.portPoolActive")(function* (
    worktree: Worktree,
  ) {
    const enabled = yield* read(
      Effect.flatMap(EngineConfig.Config, (config) =>
        config.device("portPool"),
      ),
    );
    if (!enabled) return false;
    const found = yield* identityOf(worktree);
    if (Option.isNone(found)) return false;
    return yield* read(
      Effect.flatMap(Worktrees.Worktrees, (worktrees) =>
        worktrees.portPoolActive(found.value, installed),
      ),
    );
  });

  return Ports.of({
    list: Effect.fn("Ports.list")(function* (worktree) {
      // Validated first so a bogus project id never builds a path.
      yield* read(findProject(worktree.projectId));
      const [pool, data] = yield* Effect.all(
        [
          Effect.flatMap(identityOf(worktree), (found) =>
            Option.isNone(found)
              ? Effect.succeed([])
              : poolPorts.get(found.value.path),
          ),
          read(
            Effect.flatMap(WorktreeData.WorktreeData, (worktreeData) =>
              worktreeData.document(worktree.projectId, worktree.worktreeId),
            ),
          ),
        ],
        { concurrency: 2 },
      );
      return yield* Effect.forEach(
        mergeWorktreePorts(pool, data?.ports ?? []),
        (entry) =>
          Effect.promise(() =>
            isLoopbackPortListening(entry.port, PROBE_TIMEOUT_MS),
          ).pipe(Effect.map((listening) => ({ ...entry, listening }))),
        { concurrency: "unbounded" },
      );
    }),
    portPoolInstalled: installed.pipe(
      Effect.withSpan("Ports.portPoolInstalled"),
    ),
    portPoolActive: active,
  });
});

export const layer = Layer.effect(Ports, make);
