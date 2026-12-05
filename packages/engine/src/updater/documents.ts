import type { UpdateStageResultSchema } from "@shigomori/contracts/schemas/runtime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";
import * as Predicate from "effect/Predicate";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Headers from "effect/http/Headers";
import * as HttpClientError from "effect/http/HttpClientError";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import type * as HttpClientResponse from "effect/http/HttpClientResponse";
import { elapsedMillis } from "../elapsed.ts";
import { errnoText } from "../platformErrors.ts";
import { parse, SemVer } from "semver";
import { StagingLockUnavailable, UpdateInProgress } from "../stagingLock.ts";
import { APP_REPO } from "../flavor.ts";
import { byHostKind, byPlatform } from "../platform.ts";
import { capitalized } from "@shigomori/contracts/words";
import { formatKitchen, RELEASE_LIST_URL, takes } from "../updateFeed.ts";
import { errorMessageOf } from "@shigomori/contracts/errors";

export const causeText = (cause: unknown): string => {
  if (HttpClientError.isHttpClientError(cause)) {
    const under = Predicate.hasProperty(cause.reason, "cause")
      ? cause.reason.cause
      : undefined;
    return under === undefined
      ? cause.message
      : `${cause.message}: ${causeText(under)}`;
  }
  if (PlatformError.isPlatformError(cause)) return errnoText(cause);
  return errorMessageOf(cause);
};

export class UpdatesUnavailable extends Schema.TaggedError<UpdatesUnavailable>()(
  "UpdatesUnavailable",
  {},
) {
  override get message(): string {
    return "This is the dev CLI. Dev builds have no update channel. Pull the checkout instead.";
  }
}

export class NotInBundle extends Schema.TaggedError<NotInBundle>()(
  "NotInBundle",
  {},
) {
  override get message(): string {
    return "This binary isn't running from an installed app, so there is nothing to update.";
  }
}

export class BadUpdateUrl extends Schema.TaggedError<BadUpdateUrl>()(
  "BadUpdateUrl",
  { cause: Schema.Defect() },
) {
  override get message(): string {
    const url =
      HttpClientError.isHttpClientError(this.cause) &&
      Predicate.isTagged(this.cause.reason, "InvalidUrlError")
        ? this.cause.reason.request.url
        : "";
    return `Bad update URL ${JSON.stringify(url)}: ${causeText(this.cause)}`;
  }
}

export class FeedFailed extends Schema.TaggedError<FeedFailed>()("FeedFailed", {
  source: Schema.Literals(["update-server", "release-list"]),
  reason: Schema.Literals([
    "unreachable",
    "status",
    "unreadable",
    "malformed",
    "incomplete",
  ]),
  status: Schema.optional(Schema.Int),
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    const server = this.source === "update-server";
    const cause = causeText(this.cause);
    switch (this.reason) {
      case "unreachable":
        return server
          ? `Couldn't reach the update feed: ${cause}`
          : `Couldn't reach the release list: ${cause}`;
      case "status":
        return server
          ? `The update feed answered HTTP ${this.status}.`
          : `The release list answered HTTP ${this.status}.`;
      case "unreadable":
        return `Couldn't read the release list: ${cause}`;
      case "malformed":
        return server
          ? `The update feed answered malformed JSON: ${cause}`
          : `The release list is malformed JSON: ${cause}`;
      case "incomplete":
        return "The update feed answered without a release URL or name.";
    }
  }
}

export class RateLimited extends Schema.TaggedError<RateLimited>()(
  "RateLimited",
  { retryAt: Schema.Finite },
) {
  override get message(): string {
    return `GitHub is rate-limiting update checks from this address until ${formatKitchen(this.retryAt)}.`;
  }
}

export class DownloadFailed extends Schema.TaggedError<DownloadFailed>()(
  "DownloadFailed",
  {
    reason: Schema.Literals([
      "unreachable",
      "status",
      "create",
      "interrupted",
      "finish",
    ]),
    status: Schema.optional(Schema.Int),
    path: Schema.optional(Schema.String),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    const cause = causeText(this.cause);
    switch (this.reason) {
      case "unreachable":
        return `Couldn't download the update: ${cause}`;
      case "status":
        return `Downloading the update failed with HTTP ${this.status}.`;
      case "create":
        return `Couldn't write the update to ${this.path}: ${cause}`;
      case "interrupted":
        return `The update download was interrupted: ${cause}`;
      case "finish":
        return `Couldn't finish writing the update: ${cause}`;
    }
  }
}

export class StagingFailed extends Schema.TaggedError<StagingFailed>()(
  "StagingFailed",
  {
    reason: Schema.Literals([
      "directory",
      "extract",
      "read",
      "bundles",
      "stage",
      "manifest",
    ]),
    path: Schema.optional(Schema.String),
    count: Schema.optional(Schema.Int),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    const cause = causeText(this.cause);
    switch (this.reason) {
      case "directory":
        return `Couldn't create ${this.path}: ${cause}`;
      case "extract":
        return `Couldn't extract the update: ${cause}`;
      case "read":
        return `Couldn't read ${this.path}: ${cause}`;
      case "bundles":
        return `The update zip contained ${this.count} app bundles instead of exactly one.`;
      case "stage":
        return `Couldn't stage the update: ${cause}`;
      case "manifest":
        return `Couldn't write the staging manifest: ${cause}`;
    }
  }
}

export class SignatureRejected extends Schema.TaggedError<SignatureRejected>()(
  "SignatureRejected",
  {
    reason: Schema.Literals([
      "invalid",
      "unreadable",
      "no-team-identifier",
      "installed-unsigned",
      "other-team",
      "other-app",
      "no-identifier",
      "not-newer",
      "other-version",
    ]),
    bundle: Schema.String,
    team: Schema.optional(Schema.String),
    installedTeam: Schema.optional(Schema.String),
    identifier: Schema.optional(Schema.String),
    installedIdentifier: Schema.optional(Schema.String),
    version: Schema.optional(Schema.String),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    const cause = causeText(this.cause);
    switch (this.reason) {
      case "invalid":
        return `The downloaded update failed code-signature verification: ${cause}`;
      case "unreadable":
        return `Couldn't read the code signature of ${this.bundle}: ${cause}`;
      case "no-team-identifier":
        return `codesign reported no TeamIdentifier for ${this.bundle}.`;
      case "installed-unsigned":
        return "The installed app has no Team ID to verify the update against. Refusing to install.";
      case "other-team":
        return `The downloaded update is signed by a different team (${this.team}, installed app: ${this.installedTeam}). Refusing to install.`;
      case "other-app":
        return `The downloaded update is a different app (${this.identifier}, installed app: ${this.installedIdentifier}). Refusing to install.`;
      case "no-identifier":
        return `codesign reported no Identifier for ${this.bundle}.`;
      case "not-newer":
        return `The update is version ${this.version}, which the app it would replace doesn't update to. Refusing to install.`;
      case "other-version":
        return `The downloaded update is version ${this.version}, not the release it was offered as. Refusing to install.`;
    }
  }
}

export class DigestRejected extends Schema.TaggedError<DigestRejected>()(
  "DigestRejected",
  {
    reason: Schema.Literals(["missing", "other"]),
    version: Schema.String,
  },
) {
  override get message(): string {
    return this.reason === "missing"
      ? `The release ${this.version} names no digest for its download, so it can't be checked. Refusing to install.`
      : `The download of ${this.version} doesn't match the digest its release names. Refusing to install.`;
  }
}

export class RemoveFailed extends Schema.TaggedError<RemoveFailed>()(
  "RemoveFailed",
  { path: Schema.String, cause: Schema.Defect() },
) {
  override get message(): string {
    return `Couldn't remove ${this.path}: ${causeText(this.cause)}`;
  }
}

export class NothingStaged extends Schema.TaggedError<NothingStaged>()(
  "NothingStaged",
  {},
) {
  override get message(): string {
    return "No staged update to install.";
  }
}

// Only "rollback" leaves the target missing, with the old app at `aside`.
export class SwapFailed extends Schema.TaggedError<SwapFailed>()("SwapFailed", {
  reason: Schema.Literals([
    "move-next-to",
    "move-aside",
    "install",
    "rollback",
  ]),
  aside: Schema.optional(Schema.String),
  cause: Schema.Defect(),
  rollbackCause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    const cause = causeText(this.cause);
    switch (this.reason) {
      case "move-next-to":
        return `Couldn't move the update next to the app: ${cause}`;
      case "move-aside":
        return `Couldn't move the old app aside: ${cause}`;
      case "install":
        return `Couldn't install the update: ${cause} (the old app was restored)`;
      case "rollback":
        return `Couldn't install the update (${cause}) and restoring the old app failed too (${causeText(this.rollbackCause)}). The old app is at ${this.aside}.`;
    }
  }
}

export class InvalidAppPid extends Schema.TaggedError<InvalidAppPid>()(
  "InvalidAppPid",
  {},
) {
  // Exits 2.
  get usage(): boolean {
    return true;
  }

  override get message(): string {
    return "--finish-install requires --pid <app pid>.";
  }
}

export class AppStillRunning extends Schema.TaggedError<AppStillRunning>()(
  "AppStillRunning",
  { pid: Schema.Int },
) {
  override get message(): string {
    return `Process ${this.pid} is still running after 2m0s.`;
  }
}

const theApp = () => byHostKind({ app: "the app", headless: "the host" });

export class RelaunchFailed extends Schema.TaggedError<RelaunchFailed>()(
  "RelaunchFailed",
  { version: Schema.String, cause: Schema.Defect() },
) {
  override get message(): string {
    return `Installed ${this.version} but couldn't restart ${theApp()}: ${causeText(this.cause)}`;
  }
}

export class HandoffFailed extends Schema.TaggedError<HandoffFailed>()(
  "HandoffFailed",
  {
    reason: Schema.Literals([
      "unpublished",
      "request",
      "withdraw",
      "not-taken",
      "declined",
      "nothing-staged",
      "install",
      "same-version",
      "timeout",
    ]),
    binary: Schema.optional(Schema.String),
    detail: Schema.optional(Schema.String),
    version: Schema.optional(Schema.String),
    log: Schema.optional(Schema.String),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    switch (this.reason) {
      case "unpublished":
        return byHostKind({
          app: `The app is running but hasn't published its updater state. Wait for it to finish starting (or quit it) and rerun \`${this.binary} update\`.`,
          headless: `The host is running but hasn't published its updater state. Wait for it to finish starting and rerun \`${this.binary} update\`.`,
        });
      case "request":
        return `Couldn't write the update request: ${causeText(this.cause)}`;
      case "withdraw":
        return `Couldn't take the update request back: ${causeText(this.cause)}`;
      case "not-taken":
        return byHostKind({
          app: "The app didn't pick up the update request. Quit the app and run the update again.",
          headless:
            "The host didn't pick up the update request. Restart it (`service restart`) and run the update again.",
        });
      case "declined":
        return "The restart was declined in the app, so the update wasn't installed. It stays staged for the next restart.";
      case "nothing-staged":
        return `${capitalized(theApp())} found no update newer than itself to install.`;
      case "install":
        return `Install failed: ${this.detail}`;
      case "same-version":
        return `${capitalized(theApp())} restarted but is still on ${this.version}, so the install may have failed. Check ${this.log}.`;
      case "timeout":
        return byHostKind({
          app: "The app hasn't restarted yet. It may still be waiting on a confirmation in the app (confirming there will still install the update), or the install failed. Check the app.",
          headless:
            "The host hasn't restarted yet, so the install may have failed. Check `service status` and `service logs`.",
        });
    }
  }
}

export type Running = {
  // "dev" for a build that names none.
  readonly version: string;
  // Electron's spelling (arm64, x64), which names the release zips.
  readonly arch: string;
  readonly executable: string;
  readonly pid: number;
};

export type Progress =
  | { readonly phase: "checking" }
  | {
      readonly phase: "downloading" | "verifying" | "installing" | "restarting";
      readonly version: string;
    }
  | { readonly phase: "waiting-for-app" | "waiting-for-restart" };

export type UpdateInput = {
  readonly running: Running;
  // Either stand-in turns both real endpoints off, so one flag keeps a test
  // build off them.
  readonly feedUrl?: string | undefined;
  readonly releasesUrl?: string | undefined;
  readonly progress?: ((progress: Progress) => Effect.Effect<void>) | undefined;
  // Skips a fresh kept release list, which may predate a release the device
  // was told of.
  readonly unkept?: boolean | undefined;
};

type StageResult = typeof UpdateStageResultSchema.Type;

export type UpToDate = { readonly ok: true } & Extract<
  StageResult,
  { readonly status: "up-to-date" }
>;

export type Staged = { readonly ok: true } & Extract<
  StageResult,
  { readonly status: "staged" }
>;

export type UpdateAvailable = {
  readonly ok: true;
  readonly status: "update-available";
  readonly version: string;
  readonly installed: string;
};

export type Updated = {
  readonly ok: true;
  readonly status: "updated";
  readonly from: string;
  readonly to: string;
};

export type QueryError = BadUpdateUrl | FeedFailed | RateLimited;

type LockError = UpdateInProgress | StagingLockUnavailable | StagingFailed;

export type StageError =
  | NotInBundle
  | QueryError
  | LockError
  | DownloadFailed
  | SignatureRejected
  | DigestRejected
  | RemoveFailed;

export type InstallError =
  | LockError
  | NothingStaged
  | SwapFailed
  | SignatureRejected
  | RemoveFailed;

export const FEED_TIMEOUT = Duration.seconds(30);
// The zip is about 200MB. There is no byte progress, so this is what
// unsticks a blackholed connection.
export const DOWNLOAD_TIMEOUT = Duration.minutes(20);
export const FEED_BODY_LIMIT = 1 << 20;
export const RELEASE_LIST_BODY_LIMIT = 4 << 20;

// Unauthenticated GitHub allows 60 requests an hour per address, shared
// with every other tool on the network.
export const RELEASE_LIST_MAX_AGE = 15 * 60_000;

const POLL = Duration.millis(200);
export const APP_QUIT_TIMEOUT = Duration.minutes(2);
export const RESTART_TIMEOUT = Duration.minutes(2);
export const APP_PUBLISH_TIMEOUT = Duration.seconds(20);
export const RESTART_HINT_AFTER = 15_000;
// The app looks for install requests every second.
export const CLAIM_WITHIN = 10_000;

// Counted in polls so a sleep or a clock step spends none of it, as
// Schedule's wall-clock `upTo` duration would.
export const polling = (limit: Duration.Duration) =>
  Schedule.spaced(POLL).pipe(
    Schedule.upTo({
      times: Math.ceil(Duration.toMillis(limit) / Duration.toMillis(POLL)),
    }),
  );

export const report = (input: UpdateInput, progress: Progress) =>
  input.progress?.(progress) ?? Effect.void;

export const upToDate = (running: Running): UpToDate => ({
  ok: true,
  status: "up-to-date",
  version: running.version,
});

// A crash between the swap's two renames leaves the aside bundle as the
// only copy of the app.
export const incomingName = (base: string, pid: number) =>
  `.${base}.new-${pid}`;
export const asideName = (base: string, pid: number) => `${base}.old-${pid}`;
export const isIncomingName = (base: string, name: string) =>
  name.startsWith(`.${base}.new-`);
export const isAsideName = (base: string, name: string) =>
  name.startsWith(`${base}.old-`);

export const bundleVersionArgs = (infoPlist: string) => [
  "-extract",
  "CFBundleShortVersionString",
  "raw",
  "-o",
  "-",
  infoPlist,
];

export const bundleOfBinary = (
  path: Path.Path,
  binary: string,
): Option.Option<string> => {
  const resources = path.dirname(binary);
  const contents = path.dirname(resources);
  const bundle = path.dirname(contents);
  return path.basename(resources) === "Resources" &&
    path.basename(contents) === "Contents" &&
    bundle.endsWith(".app")
    ? Option.some(bundle)
    : Option.none();
};

// An unparseable version is never one to update to or from.
export const mayUpdate = (to: string, from: string) => {
  const a = parse(to);
  const b = parse(from);
  return a !== null && b !== null && takes(b, a);
};

export const feedRequest = (url: string, running: Running) =>
  HttpClientRequest.get(url).pipe(
    HttpClientRequest.setHeader(
      "User-Agent",
      `shigoto-no-mori-cli/${running.version}`,
    ),
  );

export const header = (
  response: HttpClientResponse.HttpClientResponse,
  name: string,
) => Option.getOrUndefined(Headers.get(response.headers, name));

// In elapsed time, so a sleep or a clock step between phases doesn't move it.
export const deadlineIn = (budget: Duration.Duration) =>
  Effect.map(elapsedMillis, (now) => now + Duration.toMillis(budget));

export const within = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
  deadline: number,
) =>
  Effect.flatMap(elapsedMillis, (now) =>
    Effect.timeout(effect, Duration.millis(Math.max(0, deadline - now))),
  );

export const isBadUrl = (error: HttpClientError.HttpClientError) =>
  Predicate.isTagged(error.reason, "InvalidUrlError");

export const discard = (
  response: HttpClientResponse.HttpClientResponse,
  deadline: number,
) =>
  within(Stream.runDrain(Stream.take(response.stream, 1)), deadline).pipe(
    Effect.ignore,
  );

export const ZERO_VERSION = new SemVer("0.0.0");

// The update server serves the Mac's zips alone.
export const updateServerUrl = (input: UpdateInput) =>
  input.feedUrl || input.releasesUrl
    ? (input.feedUrl ?? "")
    : byPlatform({
        darwin: `https://update.electronjs.org/${APP_REPO}/darwin-${input.running.arch}/${input.running.version}`,
        linux: "",
        win32: "",
      });

export const releaseListUrl = (input: UpdateInput) =>
  input.feedUrl || input.releasesUrl
    ? (input.releasesUrl ?? "")
    : RELEASE_LIST_URL;

export const feedFailed =
  (source: FeedFailed["source"]) =>
  (
    reason: FeedFailed["reason"],
    fields: { readonly status?: number; readonly cause?: unknown } = {},
  ) =>
    new FeedFailed({ source, reason, ...fields });

export const bodyText = (
  response: HttpClientResponse.HttpClientResponse,
  limit: number,
) => {
  let read = 0;
  return response.stream.pipe(
    Stream.takeUntil((chunk) => (read += chunk.length) >= limit),
    Stream.runCollect,
    Effect.map((chunks) => {
      const bytes = new Uint8Array(Math.min(read, limit));
      let at = 0;
      for (const chunk of chunks) {
        const part = chunk.subarray(0, bytes.length - at);
        bytes.set(part, at);
        at += part.length;
      }
      return new TextDecoder().decode(bytes);
    }),
  );
};

// team is "" for an ad hoc signature. identifier tells one flavor's app from
// another's under the same team.
type Signer = { readonly team: string; readonly identifier: string };

export type Anchor = {
  readonly bundle: string;
  readonly signer: Effect.Effect<Signer, SignatureRejected>;
};

// Times in epoch ms, 0 for none.
export type Kept = {
  readonly url: string;
  readonly fetchedAt: number;
  readonly etag: string;
  readonly retryAt: number;
  readonly body: unknown;
};

export type Ran = {
  readonly ok: boolean;
  readonly output: string;
  readonly cause: unknown;
};

export const updaterFiles = (
  path: Pick<Path.Path, "join">,
  dataDir: string,
) => {
  const updates = path.join(dataDir, "updates");
  const staged = path.join(updates, "staged");
  return {
    updates,
    staged,
    manifest: path.join(staged, "manifest.json"),
    stagingLock: path.join(updates, "staging.pid"),
    download: path.join(updates, "download.zip"),
    extract: path.join(updates, "extract"),
    releaseList: path.join(updates, "release-list.json"),
    installLog: path.join(updates, "install.log"),
    installFailure: path.join(updates, "install-failure.json"),
    status: path.join(dataDir, "updater.json"),
    request: path.join(dataDir, "updater-request.json"),
  };
};
