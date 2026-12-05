// Against a hand-seeded data dir so the real ~/.sm is never read.
import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, realpath } from "../src/canonicalPath.ts";
import * as Effect from "effect/Effect";
import { afterEach, beforeEach, it } from "vitest";
import * as Config from "../src/Config.ts";
import * as Doctor from "../src/Doctor.ts";
import * as Registry from "../src/Registry.ts";
import { readOnly, unlistable } from "./lib/holds.ts";
import { nativefs } from "./lib/nativefs.ts";
import { type Sandbox, sandbox } from "./lib/sandbox.ts";

let box: Sandbox;
beforeEach(() => {
  box = sandbox();
});
afterEach(() => box.remove());

const run = (options: { readonly fix?: boolean } = {}) =>
  box.engine(
    Effect.flatMap(Effect.service(Doctor.Doctor), (doctor) =>
      doctor.run({
        version: "dev",
        executable: "",
        terminal: false,
        ...(options.fix === true
          ? {
              fix: {
                approve: () => Effect.succeed(true),
                failed: () => Effect.void,
              },
            }
          : {}),
      }),
    ),
  ) as Promise<Doctor.DoctorDocument>;

// One worktree moved by hand (git still lists its old path) and one whose
// folder is gone: a prune would drop both records, severing the moved one.
const movedAndGone = async () => {
  const repo = box.repo("alpha");
  await box.engine(
    Effect.gen(function* () {
      const project = yield* (yield* Registry.Registry).register({
        name: "alpha",
        path: repo,
      });
      yield* (yield* Config.Config).patchProject(Config.projectScope(project), {
        defaultBranch: "main",
        worktreeLayout: "in-project",
      });
    }),
  );
  const base = join(repo, ".shigomori", "wt");
  const outside = join(box.home, "elsewhere", "feat");
  box.git(repo, "worktree", "add", "-q", "-b", "feat", outside);
  const gone = join(base, "gone");
  box.git(repo, "worktree", "add", "-q", "-b", "gone", gone);
  const moved = join(base, "feat");
  renameSync(outside, moved);
  rmSync(gone, { recursive: true });
  return { repo, base, moved };
};

it("won't prune while a moved worktree is still unlinked", async () => {
  const { repo, moved } = await movedAndGone();
  // git can't write the re-link, so the moved worktree stays unlinked.
  const admin = join(repo, ".git", "worktrees", "feat");
  chmodSync(join(admin, "gitdir"), 0o444);
  const release = readOnly(admin);
  try {
    await run({ fix: true });
  } finally {
    release();
    chmodSync(join(admin, "gitdir"), 0o644);
  }
  // Only the gone one's record shows whether a prune ran.
  assert.ok(existsSync(join(repo, ".git", "worktrees", "gone")), "pruned");
  box.git(moved, "status");
});

it("prunes nothing while a managed folder can't be listed", async () => {
  const { base, moved } = await movedAndGone();
  const release = unlistable(base);
  try {
    await run({ fix: true });
  } finally {
    release();
  }
  box.git(moved, "status");
});

it("prunes nothing it couldn't see when the filesystem helper fails", async () => {
  const bin = realpath(mkdtempSync(join(tmpdir(), "engine-nativefs-")));
  const broken = join(bin, "nativefs");
  writeFileSync(
    broken,
    `#!/bin/sh\nif [ "$1" = lstat ]; then echo "lstat refused" >&2; exit 3; fi\nexec '${nativefs()}' "$@"\n`,
    { mode: 0o755 },
  );
  await box.remove();
  box = sandbox({ nativefs: broken });
  try {
    const { moved } = await movedAndGone();
    await run({ fix: true });
    box.git(moved, "status");
  } finally {
    rmSync(bin, { recursive: true, force: true });
  }
});
