import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "../src/canonicalPath.ts";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import { afterEach, beforeEach, describe, it } from "vitest";
import * as Landing from "../src/Landing.ts";
import * as Registry from "../src/Registry.ts";
import * as Worktrees from "../src/Worktrees.ts";
import {
  createdWorktree,
  type Engine,
  type Sandbox,
  sandbox,
} from "./lib/sandbox.ts";

let box: Sandbox;
beforeEach(() => {
  box = sandbox();
});
afterEach(() => box.remove());

// Checks are name=conclusion pairs: an empty conclusion for a running check,
// a trailing ! for a required one.
function poll(
  state: string,
  verdict: string,
  review: string,
  armed: boolean,
  ...checks: string[]
): string {
  const nodes = checks.map((check) => {
    const [name = "", raw = ""] = check.split("=");
    const conclusion = raw.replace(/!$/, "");
    return {
      name,
      status: conclusion === "" ? "IN_PROGRESS" : "COMPLETED",
      conclusion,
      isRequired: raw.endsWith("!"),
    };
  });
  return JSON.stringify({
    data: {
      repository: {
        pullRequest: {
          state,
          mergeStateStatus: verdict,
          reviewDecision: review,
          ...(armed ? { autoMergeRequest: { mergeMethod: "SQUASH" } } : {}),
          commits: {
            nodes: [{ commit: { statusCheckRollup: { contexts: { nodes } } } }],
          },
        },
      },
    },
  });
}

// Each read takes the next of `polls`, the last one answering every read
// after it.
function fakeGh(
  polls: ReadonlyArray<string>,
  options: { readonly onMerge?: string } = {},
) {
  const log = join(box.home, "gh.log");
  const pollFile = join(box.home, "polls");
  writeFileSync(pollFile, `${polls.join("\n")}\n`);
  box.fakeBin(
    "gh",
    `echo "$*" >> '${log}'
case "$*" in
  "pr list --state all --head fox --limit 10 --json "*) echo '[{"number":5,"title":"Fox","state":"OPEN","isDraft":false,"url":"u5","baseRefName":"main","headRefName":"fox","mergeStateStatus":"BLOCKED","autoMergeRequest":null}]';;
  "api graphql -F number=5 "*)
    head -n 1 '${pollFile}'
    if [ "$(wc -l < '${pollFile}')" -gt 1 ]; then
      tail -n +2 '${pollFile}' > '${pollFile}.next' && mv '${pollFile}.next' '${pollFile}'
    fi;;
  "api graphql "*) echo '{"data":{"repository":{"mergeCommitAllowed":false,"squashMergeAllowed":true,"rebaseMergeAllowed":true,"autoMergeAllowed":true}}}';;
  "pr merge 5 --auto --squash"|"pr merge 5 --squash") ${options.onMerge ?? ""};;
  "pr view 5 --json headRefOid") printf '{"headRefOid":"%s"}' "$(cat '${headFile()}')";;
  *) echo "unexpected gh $*" >&2; exit 1;;
esac`,
  );
  return {
    merges: () =>
      readFileSync(log, "utf8")
        .split("\n")
        .filter((line) => line.startsWith("pr merge ")),
  };
}

const headFile = () => join(box.home, "pr-5-head");

async function landFixture() {
  const upstream = box.repo("upstream", { "README.md": "hi\n" });
  const repo = join(box.home, "repo");
  execFileSync("git", ["clone", "-q", upstream, repo]);
  const located = await createdWorktree(box, "repo", repo);
  const { ok, error } = located as { ok?: boolean; error?: string };
  assert.notEqual(ok, false, error);
  const { worktree } = located as Worktrees.Located;
  box.git(worktree.path, "commit", "-q", "--allow-empty", "-m", "fox");
  writeFileSync(headFile(), box.git(worktree.path, "rev-parse", "HEAD").trim());
  return located as Worktrees.Located;
}

const quick = <A, E>(effect: Effect.Effect<A, E, Engine>) =>
  box.engine(
    Effect.provideService(
      effect,
      Landing.MergePollInterval,
      Duration.millis(1),
    ),
  );

const silent: Landing.Reporter = { report: () => Effect.void, color: false };

const land = (located: Worktrees.Located, reporter = silent) =>
  quick(
    Effect.flatMap(Effect.service(Landing.Landing), (landing) =>
      landing.land(
        located,
        { force: false, keepBranch: false, skipCleanup: true, stack: false },
        reporter,
      ),
    ),
  ) as Promise<Record<string, unknown>>;

const foxSurvives = async (located: Worktrees.Located) =>
  (
    (await box.engine(
      Effect.flatMap(Effect.service(Worktrees.Worktrees), (worktrees) =>
        worktrees.identities(located.project),
      ),
    )) as ReadonlyArray<Worktrees.WorktreeIdentity>
  ).some(({ branch }) => branch === "fox");

describe("commits the pull request never had", () => {
  it("land refuses to delete them, naming them, before anything merges", async () => {
    const located = await landFixture();
    const gh = fakeGh([poll("MERGED", "UNKNOWN", "", false)]);
    box.git(
      located.worktree.path,
      "commit",
      "-q",
      "--allow-empty",
      "-m",
      "late",
    );
    const doc = await land(located);
    assert.equal(doc["ok"], false);
    assert.equal(doc["code"], "unpushed-commits");
    assert.match(
      String(doc["error"]),
      /^Branch fox has a commit PR #5 doesn't have, which landing would delete: [0-9a-f]+ late\. Push them to the PR first\.$/,
    );
    assert.equal(doc["hint"], "Pass --force to discard them.");
    assert.deepEqual(gh.merges(), [], "nothing merged");
    assert.equal(await foxSurvives(located), true);
  });

  it("land refuses them after a merge GitHub answered at once", async () => {
    const located = await landFixture();
    const gh = fakeGh([poll("MERGED", "UNKNOWN", "", false)], {
      onMerge: `git -C '${located.worktree.path}' commit -q --allow-empty -m late`,
    });
    const doc = await land(located);
    assert.equal(doc["code"], "unpushed-commits", JSON.stringify(doc));
    assert.match(
      String(doc["error"]),
      /^Branch fox has a commit its merged PR #5 never had, which removing it would delete: [0-9a-f]+ late\. Push them to a new PR first\.$/,
    );
    assert.equal(
      doc["hint"],
      "Pass --force to discard them, or --keep-branch to keep the branch.",
    );
    assert.deepEqual(gh.merges(), ["pr merge 5 --auto --squash"]);
    assert.equal(await foxSurvives(located), true);
    assert.match(
      box.git(located.project.path, "log", "-1", "--format=%s", "fox"),
      /^late/,
    );
  });

  // Between the guard after the merge and the cleanup.
  const committingLate = (checkout: string): Landing.Reporter => ({
    ...silent,
    landing: () =>
      Effect.sync(() =>
        box.git(checkout, "commit", "-q", "--allow-empty", "-m", "late"),
      ),
  });

  it("land keeps a branch that gained a commit after its guard, from a worktree and from the primary", async () => {
    const located = await landFixture();
    fakeGh([poll("MERGED", "UNKNOWN", "", false)]);
    const linked = await land(located, committingLate(located.worktree.path));
    assert.equal(linked["kind"], "cleaned", JSON.stringify(linked));
    assert.equal(existsSync(located.worktree.path), false);
    assert.match(
      box.git(located.project.path, "log", "-1", "--format=%s", "fox"),
      /^late/,
    );

    const repo = located.project.path;
    box.git(repo, "checkout", "-q", "fox");
    writeFileSync(headFile(), box.git(repo, "rev-parse", "HEAD").trim());
    const primary = (await box.engine(
      Effect.gen(function* () {
        const worktrees = yield* Worktrees.Worktrees;
        return yield* worktrees.resolve(yield* worktrees.here(repo), {});
      }),
    )) as Worktrees.Located;
    const landed = await land(primary, committingLate(repo));
    assert.equal(landed["kind"], "cleaned", JSON.stringify(landed));
    assert.equal(box.git(repo, "branch", "--show-current").trim(), "main");
    assert.match(box.git(repo, "log", "-1", "--format=%s", "fox"), /^late/);
  });

  const done = (located: Worktrees.Located) =>
    box.engine(
      Effect.flatMap(Effect.service(Landing.Landing), (landing) =>
        landing.done(located, { force: false }),
      ),
    ) as Promise<Record<string, unknown>>;
  const mergedGh = (said: string) =>
    box.fakeBin(
      "gh",
      `case "$*" in
  "pr list --state merged --head fox "*) ${said};;
  *) echo "unexpected gh $*" >&2; exit 1;;
esac`,
    );

  // On the primary checkout: a linked worktree can't check main out.
  it("done refuses a branch its merged PR doesn't hold whole, and one GitHub couldn't be asked about", async () => {
    const upstream = box.repo("upstream", { "README.md": "hi\n" });
    const repo = join(box.home, "repo");
    execFileSync("git", ["clone", "-q", upstream, repo]);
    box.git(repo, "checkout", "-q", "-b", "fox");
    box.git(repo, "commit", "-q", "--allow-empty", "-m", "fox");
    const head = box.git(repo, "rev-parse", "HEAD").trim();
    box.git(repo, "commit", "-q", "--allow-empty", "-m", "late");
    const located = (await box.engine(
      Effect.gen(function* () {
        yield* (yield* Registry.Registry).register({
          name: "repo",
          path: repo,
        });
        const worktrees = yield* Worktrees.Worktrees;
        return yield* worktrees.resolve(yield* worktrees.here(repo), {});
      }),
    )) as Worktrees.Located;
    const kept = () => {
      assert.equal(box.git(repo, "branch", "--show-current").trim(), "fox");
      assert.match(box.git(repo, "log", "-1", "--format=%s", "fox"), /^late/);
    };

    mergedGh(`echo '[{"number":5,"headRefOid":"${head}"}]'`);
    const unpushed = await done(located);
    assert.equal(
      unpushed["code"],
      "unpushed-commits",
      JSON.stringify(unpushed),
    );
    kept();

    mergedGh(`echo 'error connecting to api.github.com' >&2; exit 1`);
    const unasked = await done(located);
    assert.equal(unasked["ok"], false, JSON.stringify(unasked));
    kept();
  });

  // git reads a bare name as a tag first.
  it("done refuses a branch only a tag of its name is merged as", async () => {
    const upstream = box.repo("upstream", { "README.md": "hi\n" });
    const repo = join(box.home, "repo");
    execFileSync("git", ["clone", "-q", upstream, repo]);
    box.git(repo, "tag", "fox");
    box.git(repo, "checkout", "-q", "-b", "fox");
    box.git(repo, "commit", "-q", "--allow-empty", "-m", "fox");
    const located = (await box.engine(
      Effect.gen(function* () {
        yield* (yield* Registry.Registry).register({
          name: "repo",
          path: repo,
        });
        const worktrees = yield* Worktrees.Worktrees;
        return yield* worktrees.resolve(yield* worktrees.here(repo), {});
      }),
    )) as Worktrees.Located;
    mergedGh(`echo '[]'`);
    const refused = await done(located);
    assert.equal(refused["ok"], false, JSON.stringify(refused));
    assert.match(
      box.git(repo, "log", "-1", "--format=%s", "refs/heads/fox"),
      /^fox/,
    );
  });
});

// The checkout runs the user's hooks after the merge was verified.
it("done keeps a branch the checkout's hook committed to", async () => {
  const upstream = box.repo("upstream", { "README.md": "hi\n" });
  const repo = join(box.home, "repo");
  execFileSync("git", ["clone", "-q", upstream, repo]);
  box.git(repo, "checkout", "-q", "-b", "fox");
  const located = (await box.engine(
    Effect.gen(function* () {
      yield* (yield* Registry.Registry).register({ name: "repo", path: repo });
      const worktrees = yield* Worktrees.Worktrees;
      return yield* worktrees.resolve(yield* worktrees.here(repo), {});
    }),
  )) as Worktrees.Located;
  const hook = join(repo, ".git", "hooks", "post-checkout");
  writeFileSync(
    hook,
    `#!/bin/sh
git update-ref refs/heads/fox "$(git commit-tree -p fox -m late 'fox^{tree}')"
`,
    { mode: 0o755 },
  );

  const done = (await box.engine(
    Effect.flatMap(Effect.service(Landing.Landing), (landing) =>
      landing.done(located, { force: false }),
    ),
  )) as Record<string, unknown>;
  assert.equal(done["deletedBranch"], undefined, JSON.stringify(done));
  assert.equal(box.git(repo, "branch", "--show-current").trim(), "main");
  assert.match(box.git(repo, "log", "-1", "--format=%s", "fox"), /^late/);
});
