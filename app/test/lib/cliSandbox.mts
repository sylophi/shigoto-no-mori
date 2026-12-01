import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, realpath } from "@shigomori/engine/canonicalPath";
import { promisify } from "node:util";
import { GIT_IDENTITY } from "../../../test/gitIsolation.ts";
import { createCliRunner, scrubProcessGitEnv } from "./checkKit.mts";
import { addProject, builtSm, hostEngine, smBinaryPath } from "./smBinary.mts";

const execFileP = promisify(execFile);

function gitFailure(cwd: string, args: string[], error: unknown): Error {
  const failure = error as Error & {
    stdout?: string | Buffer;
    stderr?: string | Buffer;
  };
  return new Error(
    `git ${args.join(" ")} in ${cwd} failed: ${failure.stderr || failure.stdout || failure.message}`,
    { cause: error },
  );
}

export function cliSandbox(prefix: string, extraSmEnv: NodeJS.ProcessEnv = {}) {
  // realpath because worktree ids derive from git's resolved paths.
  const sandbox = realpath(mkdtempSync(join(tmpdir(), prefix)));
  const dataDir = join(sandbox, "data");

  // On process.env itself: the code under test runs git in THIS process, so
  // a lefthook-exported GIT_DIR would point it at the real repository.
  scrubProcessGitEnv({ LC_ALL: "C", ...GIT_IDENTITY });
  const baseEnv = { ...process.env };
  const smEnv = { ...baseEnv, SHIGOMORI_DATA_DIR: dataDir, ...extraSmEnv };

  async function git(
    cwd: string,
    args: string[],
  ): Promise<{ stdout: string; stderr: string }> {
    try {
      return await execFileP("git", args, {
        cwd,
        env: baseEnv,
        maxBuffer: 16 * 1024 * 1024,
        encoding: "utf8",
      });
    } catch (error) {
      throw gitFailure(cwd, args, error);
    }
  }

  async function gitOut(cwd: string, ...args: string[]): Promise<string> {
    const { stdout } = await git(cwd, args);
    return stdout.trim();
  }

  async function commitFile(
    dir: string,
    file: string,
    content: string | NodeJS.ArrayBufferView,
    message: string,
  ): Promise<void> {
    writeFileSync(join(dir, file), content);
    await git(dir, ["add", "-A"]);
    await git(dir, ["commit", "-qm", message]);
  }

  async function addWorktree(
    repo: string,
    name: string,
    branch: string,
    file?: string,
    content = `${branch}\n`,
    message = branch,
  ): Promise<string> {
    const path = join(sandbox, name);
    await git(repo, ["worktree", "add", "-q", "-b", branch, path]);
    if (file !== undefined) await commitFile(path, file, content, message);
    return path;
  }

  async function disableAutoGc(repo: string): Promise<void> {
    await git(repo, ["config", "gc.auto", "0"]);
    await git(repo, ["config", "maintenance.auto", "false"]);
  }

  async function initRepo(name: string): Promise<string> {
    await git(sandbox, ["init", "-q", "-b", "main", name]);
    const repo = join(sandbox, name);
    await disableAutoGc(repo);
    return repo;
  }

  async function cloneRepo(repo: string, name: string): Promise<string> {
    await git(sandbox, ["clone", "-q", "--", repo, name]);
    const clone = join(sandbox, name);
    await disableAutoGc(clone);
    return clone;
  }

  const { runCli, sm } = createCliRunner(smBinaryPath(), smEnv);
  let engine: { close: () => Promise<void> } | undefined;

  return {
    sandbox,
    dataDir,
    smEnv,
    git,
    gitOut,
    commitFile,
    addWorktree,
    initRepo,
    cloneRepo,
    runCli,
    sm,
    buildSm: async () => {
      builtSm();
    },
    async useCli(): Promise<void> {
      engine = await hostEngine(dataDir, join(builtSm(), "..", "nativefs"));
    },
    async projectIdOf(path: string): Promise<string> {
      return (await addProject(sm, path)).id;
    },
    remove: async () => {
      await engine?.close();
      rmSync(sandbox, { recursive: true, force: true });
    },
  };
}
