// Scrubs GIT_* vars (e.g. from pre-commit hooks) and disables global/system git
// config so test git invocations never touch this repository or trigger user
// signing keys.
import { dirname } from "node:path";

const repositoryRoot = dirname(import.meta.dirname);

const ISOLATING = {
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_SYSTEM: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
} as const;

const isOutsideGitVariable = (key: string): boolean =>
  key.startsWith("GIT_") &&
  key !== "GIT_CEILING_DIRECTORIES" &&
  !(key in ISOLATING);

export function isolateGit(env: NodeJS.ProcessEnv = process.env): void {
  for (const key of Object.keys(env)) {
    if (isOutsideGitVariable(key)) delete env[key];
  }
  env.GIT_CEILING_DIRECTORIES = repositoryRoot;
  Object.assign(env, ISOLATING);
}

export function isolatedGitEnv(
  env: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const copy = { ...env };
  isolateGit(copy);
  return copy;
}

export const GIT_IDENTITY = {
  GIT_AUTHOR_NAME: "sm",
  GIT_AUTHOR_EMAIL: "sm@example.test",
  GIT_COMMITTER_NAME: "sm",
  GIT_COMMITTER_EMAIL: "sm@example.test",
} as const;
