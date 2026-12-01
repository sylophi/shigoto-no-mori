import { execSync } from "node:child_process";

// Bounded so a stalled git ls-remote drops the version instead of hanging the
// build.
function gitOutput(args: string): string | undefined {
  try {
    return execSync(`git ${args}`, {
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 10_000,
    })
      .toString()
      .trim();
  } catch {
    return undefined;
  }
}

function remoteTag(sha: string): string | undefined {
  return gitOutput(
    `ls-remote --tags https://github.com/${process.env.VERCEL_GIT_REPO_OWNER}/${process.env.VERCEL_GIT_REPO_SLUG}`,
  )
    ?.split("\n")
    .find((line) => line.startsWith(`${sha}\t`))
    ?.split("\t")[1]
    ?.replace(/^refs\/tags\/|\^\{\}$/g, "");
}

// Release CI checks out a detached commit without tags.
function releaseTag(vercelSha: string | undefined): string | undefined {
  if (vercelSha) return remoteTag(vercelSha);
  if (process.env.GITHUB_REF_TYPE === "tag") return process.env.GITHUB_REF_NAME;
  return gitOutput("describe --tags --exact-match HEAD");
}

// Vercel deploys lack a git repo, so read the commit from env and match git's
// short length.
export function buildInfoDefine(mode: string): Record<string, string> {
  const vercelSha = process.env.VERCEL_GIT_COMMIT_SHA;
  const sha = vercelSha
    ? vercelSha.slice(0, 8)
    : gitOutput("rev-parse --short HEAD");
  // Release CI stamps app/package.json before building, so exclude it from the
  // dirty check.
  const dirty =
    (gitOutput(`status --porcelain -- ":(exclude,top)app/package.json"`) ??
      "") !== "";
  const commit = sha ? (dirty ? `${sha}-dirty` : sha) : "unknown";
  const tag = releaseTag(vercelSha);
  // Bare version without leading "v" to match app.getVersion().
  const version =
    mode === "production" ? (tag?.replace(/^v/, "") ?? "unknown") : "dev";
  return {
    __APP_VERSION__: JSON.stringify(version),
    __APP_COMMIT__: JSON.stringify(commit),
  };
}
