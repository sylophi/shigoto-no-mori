// Every caller reads the list from the engine as sm projects list does, so none
// can be behind a write made here or in a terminal.
import type { Project, Worktree } from "@shigomori/contracts/schemas";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Git from "@shigomori/engine/Git";
import * as Projects from "@shigomori/engine/Projects";
import * as Registry from "@shigomori/engine/Registry";
import * as Worktrees from "@shigomori/engine/Worktrees";
import { handedRemotes, pickCloneUrl } from "@shared/cloneUrl";
import { changing } from "../Engine";

export const listedProjects = Effect.flatMap(
  Registry.Registry,
  (registry) => registry.listed,
);

const projectRows = Effect.flatMap(Registry.Registry, (registry) =>
  registry.rows({ icons: false }),
);

export const addProject = (path: string, terrier?: boolean) =>
  changing(
    Effect.flatMap(Projects.Projects, (projects) =>
      projects.add(path, { terrier }),
    ),
    {},
  );

export const relocateProject = (id: string, path: string) =>
  changing(
    Effect.gen(function* () {
      const project = yield* findProject(id);
      const relocated = yield* (yield* Worktrees.Worktrees).relocateProject(
        project,
        path,
      );
      return relocated.project;
    }),
    { projectId: id },
  );

export const listProjectsWithStatus = Effect.map(projectRows, (rows) =>
  rows.map((row) => ({
    id: row.id,
    name: row.name,
    path: row.path,
    ...(row.source === undefined ? {} : { source: row.source }),
    pathExists: row.pathExists,
    lastUsed: row.lastUsed,
    recentCount: row.recentCount,
    identity: row.identity,
    remote: row.remote,
  })),
);

class NoLocalBranchesError extends Schema.TaggedError<NoLocalBranchesError>()(
  "NoLocalBranchesError",
  { path: Schema.String },
) {
  override get message(): string {
    return `No local branches found in ${this.path}`;
  }
}

// ref is what rows are measured against and new worktrees branch from
// (origin/main). branch is the local branch it names (main), which a clone on
// another device checks out.
export const defaultBranchOf = Effect.fnUntraced(function* (project: Project) {
  const { rows } = yield* (yield* Worktrees.Worktrees).identityList([project], {
    primaryRef: true,
  });
  const [first] = rows;
  if (first?.primaryRef === undefined || first.primaryBranch === undefined) {
    return yield* new NoLocalBranchesError({ path: project.path });
  }
  return { ref: first.primaryRef, branch: first.primaryBranch };
});

export const handedCloneUrl = Effect.fnUntraced(function* (path: string) {
  const git = yield* Git.Git;
  const [configured, effective] = yield* Effect.all(
    [git.listConfiguredRemoteEntries(path), git.listRemoteEntries(path)],
    { concurrency: 2 },
  );
  return pickCloneUrl(handedRemotes(configured, effective));
});

// First registry match wins: two local clones of the same repo are both
// legitimate targets. Read fresh rather than trusted from the caller, so a pull
// can never be aimed at a non-matching repo.
export const findProjectByIdentity = (identity: string) =>
  Effect.map(projectRows, (rows) =>
    rows.find((row) => row.pathExists && row.identity === identity),
  );

class NoProjectOfIdentityError extends Schema.TaggedError<NoProjectOfIdentityError>()(
  "NoProjectOfIdentityError",
  {},
) {
  override get message(): string {
    return "No local project matches this repository. Add a clone of it to this device first.";
  }
}

export const findProjectByIdentityOrFail = (identity: string) =>
  findProjectByIdentity(identity).pipe(
    Effect.filterOrFail(
      (project) => project !== undefined,
      () => new NoProjectOfIdentityError(),
    ),
  );

export const findProject = Effect.fnUntraced(function* (projectId: string) {
  const worktrees = yield* Worktrees.Worktrees;
  return yield* worktrees.resolveProjectById(
    yield* worktrees.nowhere,
    projectId,
  );
});

// A refresh asks for every project's rows at once, and each list probes up to
// six rows at a time (five gits a row), so this keeps a refresh from forking
// hundreds of gits.
const rowLists = Semaphore.makeUnsafe(2);

export const hostWorktree = ({
  projectName: _projectName,
  agentSessions,
  ...row
}: Worktrees.WorktreeRow): Worktree => ({
  ...row,
  agentSessions: agentSessions.map(({ waits: _waits, ...session }) => session),
});

// A project whose checkouts git can't list reads as having none, as the
// terminal's listing skips it.
export const listWorktrees = (projectId: string) =>
  Effect.gen(function* () {
    const project = yield* findProject(projectId);
    const listing = yield* (yield* Worktrees.Worktrees).list([project]);
    return listing.rows.map(hostWorktree);
  }).pipe(rowLists.withPermits(1));

export const worktreeRow = (located: Worktrees.Located) =>
  Effect.map(
    Effect.flatMap(Worktrees.Worktrees, (worktrees) =>
      worktrees.row(located, { settle: true }),
    ),
    hostWorktree,
  );

export const findWorktreeIdentity = Effect.fnUntraced(function* (
  projectId: string,
  worktreeId: string,
  opts: { primaryRef?: boolean } = {},
) {
  const located = yield* findProjectAndWorktree(projectId, worktreeId);
  return yield* (yield* Worktrees.Worktrees).identityRow(located, {
    primaryRef: opts.primaryRef === true,
  });
});

// A peer or mirror session may hold an id from before a move.
export const currentWorktreeId = (projectId: string, worktreeId: string) =>
  findProjectAndWorktree(projectId, worktreeId).pipe(
    Effect.map(({ worktree }) => worktree.id),
    Effect.catchTags({
      UnknownWorktreeError: () => Effect.succeed(worktreeId),
    }),
  );

export const findProjectAndWorktree = Effect.fnUntraced(function* (
  projectId: string,
  worktreeId: string,
) {
  const worktrees = yield* Worktrees.Worktrees;
  return yield* worktrees.resolveById(yield* worktrees.nowhere, {
    projectId,
    worktreeId,
  });
});

export const findWorktreePath = (scope: {
  projectId: string;
  worktreeId: string;
}) =>
  Effect.map(
    findProjectAndWorktree(scope.projectId, scope.worktreeId),
    ({ worktree }) => worktree.path,
  );
