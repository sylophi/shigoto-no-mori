import { expandHome } from "@shared/paths";
import type { HandlerContext } from "@shared/ipc/transport";
import { fetchRemoteImage } from "@host/lib/projects/remoteImage";
import type { EffectHandlers, ViewHandlers } from "@shigomori/contracts/types";
import * as Effect from "effect/Effect";
import * as Views from "@host/lib/Views";
import { gitContract } from "@shigomori/contracts/modules/git";
import * as Git from "@shigomori/engine/Git";
import { projectsContract } from "@shigomori/contracts/modules/projects";
import {
  addCheckout,
  cloneProject,
  createProject,
  deleteProject,
  removeProject,
  reorderProject,
} from "@host/lib/projects/registering";
import {
  defaultBranchOf,
  findProject,
  listProjectsWithStatus,
  relocateProject,
} from "@host/lib/projects";
import { cloneProjectFromDevice } from "@host/lib/sync/cloneFromPeer";
import { scriptEventNotifier } from "../scriptRun";
import * as CarryOver from "@shigomori/engine/CarryOver";
import type { HostServices } from "@host/process/services";
import * as Worktrees from "@host/lib/Worktrees";
import type * as Engine from "@host/lib/Engine";
import * as EngineWorktrees from "@shigomori/engine/Worktrees";
import * as Icons from "@shigomori/engine/Icons";
import * as Option from "effect/Option";

const checkoutsOf = (projectId: string) =>
  Effect.flatMap(
    Effect.all([findProject(projectId), Worktrees.Worktrees]),
    ([project, worktrees]) =>
      worktrees.carryOverCheckouts(project.id, project.path),
  );

const WATCH = "projects:watch";

// The caller opens the project's page next, which the list must already
// name.
const listed = <A, E, R>(added: Effect.Effect<A, E, R>) =>
  Effect.tap(added, () => Views.refresh(WATCH));

export const projectsViews: ViewHandlers<
  typeof projectsContract,
  Views.Services | Engine.Services
> = {
  watch: () =>
    Views.view(
      WATCH,
      () => listProjectsWithStatus,
      Views.either(
        Views.wrote(
          "projects",
          "project_order",
          "project_config",
          "usage",
          "device_config",
        ),
        Views.pushed(gitContract, "projectChanged"),
      ),
    ),
};

export const projectsHandlers = {
  list: () => listProjectsWithStatus,

  add: ({ path, terrier }) => listed(addCheckout(path, terrier)),

  clone: (input, ctx) =>
    listed(
      cloneProject(input, ctx.notifier(projectsContract, "cloneProgress")),
    ),

  cloneFromDevice: (input, ctx) =>
    cloneProjectFromDevice(
      input,
      ctx.notifier(projectsContract, "cloneFromDeviceProgress"),
    ),

  create: (input) => listed(createProject(input)),

  remove: ({ id }) => removeProject(id),

  delete: ({ id }, ctx) => deleteProject(id, scriptEventNotifier(ctx)),

  relocate: ({ id, path }) => relocateProject(id, expandHome(path)),

  reorder: (input) => reorderProject(input),

  defaultBranch: ({ projectId }) =>
    Effect.map(
      Effect.flatMap(findProject(projectId), defaultBranchOf),
      ({ ref }) => ref,
    ),

  listBranches: ({ projectId }) =>
    Effect.gen(function* () {
      const project = yield* findProject(projectId);
      return yield* (yield* Git.Git).listBranches(project.path);
    }),

  pickWorktreeName: ({ projectId }) =>
    Effect.gen(function* () {
      const project = yield* findProject(projectId);
      const { name } = yield* (yield* EngineWorktrees.Worktrees).destination(
        project,
        "",
      );
      return name;
    }),

  worktreeIncludeStatus: ({ projectId }) =>
    Effect.flatMap(
      Effect.all([checkoutsOf(projectId), CarryOver.CarryOver]),
      ([checkouts, carryOver]) =>
        carryOver.includeStatus(checkouts.map(({ path }) => path)),
    ),

  carryOverListing: ({ projectId, relative, ruleIgnored }) =>
    Effect.flatMap(
      Effect.all([checkoutsOf(projectId), Worktrees.Worktrees]),
      ([checkouts, worktrees]) =>
        worktrees.carryOverCandidates(checkouts, relative, { ruleIgnored }),
    ),

  carryOverStats: ({ projectId, paths }) =>
    Effect.flatMap(
      Effect.all([checkoutsOf(projectId), Worktrees.Worktrees]),
      ([checkouts, worktrees]) => worktrees.carryOverStats(checkouts, paths),
    ),

  icon: ({ projectId }) =>
    Effect.gen(function* () {
      const project = yield* findProject(projectId);
      const icon = yield* (yield* Icons.Icons).bytes(project.path, {
        rescanMisses: true,
      });
      return Option.getOrNull(icon);
    }),

  remoteImage: ({ projectId, url }) =>
    Effect.gen(function* () {
      const project = yield* findProject(projectId);
      const remotes = yield* (yield* Git.Git).listRemoteEntries(project.path);
      return yield* fetchRemoteImage(
        remotes.map((remote) => remote.url),
        url,
      );
    }),
} satisfies EffectHandlers<
  typeof projectsContract,
  HandlerContext,
  HostServices
>;
