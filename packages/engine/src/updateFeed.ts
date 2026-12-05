import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { parse, type SemVer } from "semver";
import { APP_REPO } from "./flavor.ts";
import { byPlatform, current as currentPlatform } from "./platform.ts";

export const RELEASE_LIST_URL = `https://api.github.com/repos/${APP_REPO}/releases?per_page=100`;

export type ReleaseInfo = {
  readonly url: string;
  // "sha256:<hex>", or "" when the feed names none.
  readonly digest: string;
  readonly version: string;
  readonly notes: string;
  // ISO 8601, or "" when absent or unreadable.
  readonly releaseDate: string;
};

// Read as Go's encoding/json reads structs: missing or null is the zero
// value and only a wrong type fails. GitHub sends null for empty fields.
const Text = Schema.optional(Schema.NullOr(Schema.String));
const Flag = Schema.optional(Schema.NullOr(Schema.Boolean));

// A missing URL or name is its own failure, told after decoding.
export const FeedAnswer = Schema.NullOr(
  Schema.Struct({ url: Text, name: Text, notes: Text, pub_date: Text }),
);

const GitHubRelease = Schema.NullOr(
  Schema.Struct({
    tag_name: Text,
    prerelease: Flag,
    draft: Flag,
    body: Text,
    published_at: Text,
    html_url: Text,
    assets: Schema.optional(
      Schema.NullOr(
        Schema.Array(
          Schema.NullOr(
            Schema.Struct({
              name: Text,
              browser_download_url: Text,
              digest: Text,
            }),
          ),
        ),
      ),
    ),
  }),
);
type GitHubRelease = typeof GitHubRelease.Type;

export const ReleaseList = Schema.NullOr(Schema.Array(GitHubRelease));

export const MatchingRefs = Schema.Array(Schema.Struct({ ref: Schema.String }));

export const ReleaseListCache = Schema.Struct({
  // A stand-in's list never answers for the real endpoint, or the reverse.
  url: Schema.String,
  fetchedAt: Schema.String,
  etag: Schema.optional(Schema.String),
  retryAt: Schema.optional(Schema.String),
  body: Schema.optionalKey(Schema.Unknown),
});

// Asset names are set by release.yml and app/scripts/package-linux.mts.
const ARCHIVE = { darwin: ".zip", linux: ".tar.gz", win32: ".nupkg" } as const;

const assetOf = (release: GitHubRelease, arch: string) => {
  const archive = byPlatform(ARCHIVE);
  return (release?.assets ?? []).find((asset) => {
    const name = asset?.name ?? "";
    return (
      name.endsWith(archive) && name.includes(`-${currentPlatform()}-${arch}-`)
    );
  });
};

// What a build may update to: a newer release of its own major, or of the
// next major's first minor line, which is then the only line that has to
// read the last major's data.
export const takes = (current: SemVer, version: SemVer) =>
  version.compare(current) > 0 &&
  (version.major === current.major ||
    (version.major === current.major + 1 && version.minor === 0));

// Semver ranks alpha < beta < rc < full, so a build never moves back a stage.
// Like the update server, this hides a prerelease-flagged release under a full
// tag and skips one whose asset isn't uploaded yet (minutes after the tag).
export const pickRelease = (
  current: SemVer,
  releases: ReadonlyArray<GitHubRelease>,
  arch: string,
): ReleaseInfo | undefined => {
  const onPrerelease = current.prerelease.length > 0;
  let best: {
    release: GitHubRelease;
    version: SemVer;
    url: string;
    digest: string;
  } | null = null;
  for (const release of releases) {
    const tag = release?.tag_name ?? "";
    const version = parse(tag);
    if (version === null || !takes(current, version)) continue;
    if (best !== null && version.compare(best.version) <= 0) continue;
    if (version.prerelease.length > 0) {
      if (!onPrerelease) continue;
    } else if (release?.prerelease === true) {
      continue;
    }
    const asset = assetOf(release, arch);
    const url = asset?.browser_download_url ?? "";
    if (url === "") continue;
    best = { release, version, url, digest: asset?.digest ?? "" };
  }
  if (best === null) return undefined;
  return {
    url: best.url,
    digest: best.digest,
    version: trimV(best.release?.tag_name ?? ""),
    notes: best.release?.body ?? "",
    releaseDate: parseReleaseDate(best.release?.published_at ?? ""),
  };
};

// Once a later major is out, the next major's first minor line is all a build
// takes, and its newest release may be off the list's first page.
export const behind = (
  current: SemVer,
  releases: ReadonlyArray<GitHubRelease>,
) =>
  releases.some(
    (release) => (parse(release?.tag_name ?? "")?.major ?? 0) > current.major,
  );

// The tags of that line a build's stage allows, newest first.
export const bridgingTags = (current: SemVer, refs: typeof MatchingRefs.Type) =>
  refs
    .flatMap(({ ref }) => parse(ref.slice("refs/tags/".length)) ?? [])
    .filter(
      (version) =>
        current.prerelease.length > 0 || version.prerelease.length === 0,
    )
    .toSorted((a, b) => b.compare(a))
    .map((version) => version.raw);

export const trimV = (tag: string) =>
  tag.startsWith("v") ? tag.slice(1) : tag;

const RFC3339 =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

export const parseRfc3339 = (text: string) => {
  const ms = RFC3339.test(text) ? Date.parse(text) : Number.NaN;
  return Number.isNaN(ms) ? undefined : ms;
};

// Anything unreadable is "" rather than a failed update.
export const parseReleaseDate = (raw: string) => {
  const ms = parseRfc3339(raw);
  return ms === undefined
    ? ""
    : new Date(ms).toISOString().replace(/\.\d+Z$/, "Z");
};

export type AppStatus = {
  readonly pid: number;
  readonly appVersion: string;
  readonly state: { readonly kind: string; readonly message: string };
  readonly handoff?: {
    readonly id: string;
    readonly outcome: string;
    readonly message: string;
  };
};

const textOf = (value: unknown) => (typeof value === "string" ? value : "");

export const appStatusOf = (value: unknown): AppStatus | undefined => {
  if (!Predicate.isObject(value)) return undefined;
  const pid = value["pid"];
  if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 0) {
    return undefined;
  }
  const state = Predicate.isObject(value["state"]) ? value["state"] : {};
  const handoff = value["handoff"];
  return {
    pid,
    appVersion: textOf(value["appVersion"]),
    state: { kind: textOf(state["kind"]), message: textOf(state["message"]) },
    ...(Predicate.isObject(handoff)
      ? {
          handoff: {
            id: textOf(handoff["id"]),
            outcome: textOf(handoff["outcome"]),
            message: textOf(handoff["message"]),
          },
        }
      : {}),
  };
};

const pad = (value: number, width = 2) =>
  String(Math.abs(value)).padStart(width, "0");

export const formatLocalRfc3339 = (ms: number) => {
  const date = new Date(ms);
  const east = -date.getTimezoneOffset();
  const zone =
    east === 0
      ? "Z"
      : `${east < 0 ? "-" : "+"}${pad(Math.trunc(east / 60))}:${pad(east % 60)}`;
  return `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}${zone}`;
};

export const formatKitchen = (ms: number) => {
  const date = new Date(ms);
  const hours = date.getHours();
  return `${hours % 12 === 0 ? 12 : hours % 12}:${pad(date.getMinutes())}${hours < 12 ? "AM" : "PM"}`;
};

// GitHub spends the hourly budget with a 403 that says so, and 429 is its
// secondary limit. Any other 403 is a real refusal.
export const isRateLimited = (status: number, remaining: string | undefined) =>
  status === 429 || (status === 403 && remaining === "0");

export const RATE_LIMIT_WAIT_MAX = 3_600_000;

const seconds = (text: string | undefined) =>
  text !== undefined && /^\d+$/.test(text) ? Number(text) : undefined;

// Capped at an hour so a bogus header can't park checks for a day.
export const rateLimitReset = (
  headers: { readonly reset?: string; readonly retryAfter?: string },
  now: number,
) => {
  const limit = now + RATE_LIMIT_WAIT_MAX;
  const reset = seconds(headers.reset);
  if (reset !== undefined) {
    const at = reset * 1000;
    if (at > now && at < limit) return at;
  }
  const after = seconds(headers.retryAfter);
  if (after !== undefined && after > 0 && after < 3600) {
    return now + after * 1000;
  }
  return limit;
};
