import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientError from "effect/http/HttpClientError";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import type * as HttpClientResponse from "effect/http/HttpClientResponse";
import { type Flavor, flavorNames } from "../flavor.ts";
import { parse, type SemVer } from "semver";
import {
  behind,
  bridgingTags,
  FeedAnswer,
  isRateLimited,
  MatchingRefs,
  parseReleaseDate,
  parseRfc3339,
  pickRelease,
  RATE_LIMIT_WAIT_MAX,
  rateLimitReset,
  ReleaseList,
  ReleaseListCache,
  type ReleaseInfo,
  trimV,
} from "../updateFeed.ts";
import {
  BadUpdateUrl,
  FEED_BODY_LIMIT,
  FEED_TIMEOUT,
  type Kept,
  mayUpdate,
  RELEASE_LIST_BODY_LIMIT,
  RELEASE_LIST_MAX_AGE,
  RateLimited,
  type Running,
  type UpdateInput,
  ZERO_VERSION,
  bodyText,
  deadlineIn,
  discard,
  feedFailed,
  feedRequest,
  header,
  isBadUrl,
  releaseListUrl,
  updateServerUrl,
  within,
} from "./documents.ts";
import type { FilesArea } from "./files.ts";

const releasesOf = (body: unknown) =>
  Schema.decodeUnknownEffect(ReleaseList)(body).pipe(
    Effect.map((releases) => releases ?? []),
    Effect.mapError((cause) =>
      feedFailed("release-list")("malformed", { cause }),
    ),
  );

const githubRequest = (url: string, running: Running, etag = "") =>
  feedRequest(url, running).pipe(
    HttpClientRequest.setHeaders({
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      ...(etag === "" ? {} : { "If-None-Match": etag }),
    }),
  );

export const makeFeeds = ({
  flavor,
  files,
}: {
  readonly flavor: Flavor;
  readonly files: FilesArea;
}) =>
  Effect.gen(function* () {
    const http = yield* HttpClient.HttpClient;
    // Never a dev build, or a test flavor on the real endpoints.
    const updates = (endpoints: {
      readonly feedUrl?: string;
      readonly releasesUrl?: string;
    }) =>
      flavorNames(flavor).updates ||
      (flavorNames(flavor).debuggable &&
        Boolean(endpoints.feedUrl || endpoints.releasesUrl));

    const releaseListPath = files.at.releaseList;
    const { readShared, writeShared } = files;
    // No trace ids, since it leaves for GitHub.
    const send = <E>(
      request: HttpClientRequest.HttpClientRequest,
      deadline: number,
      unreachable: (cause: unknown) => E,
    ) =>
      within(
        http
          .execute(request)
          .pipe(
            Effect.provideService(HttpClient.TracerPropagationEnabled, false),
          ),
        deadline,
      ).pipe(
        Effect.mapError((cause) =>
          HttpClientError.isHttpClientError(cause) && isBadUrl(cause)
            ? new BadUpdateUrl({ cause })
            : unreachable(cause),
        ),
      );

    const listFailed = feedFailed("release-list");
    const jsonOf = Effect.fnUntraced(function* (
      response: HttpClientResponse.HttpClientResponse,
      deadline: number,
    ) {
      const text = yield* within(
        bodyText(response, RELEASE_LIST_BODY_LIMIT),
        deadline,
      ).pipe(Effect.mapError((cause) => listFailed("unreadable", { cause })));
      return yield* Effect.try({
        try: (): unknown => JSON.parse(text),
        catch: (cause) => listFailed("malformed", { cause }),
      });
    });

    // 204 is nothing newer. Any answer but 200 or 204 means a broken feed.
    const queryUpdateServer = Effect.fn("Updater.queryUpdateServer")(function* (
      input: UpdateInput,
    ) {
      const { running } = input;
      const url = updateServerUrl(input);
      const failed = feedFailed("update-server");
      const deadline = yield* deadlineIn(FEED_TIMEOUT);
      const response = yield* send(
        feedRequest(url, running),
        deadline,
        (cause) => failed("unreachable", { cause }),
      );
      if (response.status !== 200) yield* discard(response, deadline);
      if (response.status === 204) return undefined;
      if (response.status !== 200) {
        return yield* failed("status", { status: response.status });
      }
      const answer = yield* within(
        bodyText(response, FEED_BODY_LIMIT).pipe(
          Effect.flatMap(
            Schema.decodeUnknownEffect(Schema.fromJsonString(FeedAnswer)),
          ),
        ),
        deadline,
      ).pipe(Effect.mapError((cause) => failed("malformed", { cause })));
      const zip = answer?.url ?? "";
      const version = trimV(answer?.name ?? "");
      if (zip === "" || version === "") return yield* failed("incomplete");
      return {
        url: zip,
        digest: "",
        version,
        notes: answer?.notes ?? "",
        releaseDate: parseReleaseDate(answer?.pub_date ?? ""),
      } satisfies ReleaseInfo;
    });

    const readReleaseListCache = (url: string) =>
      readShared(releaseListPath, (value): Option.Option<Kept> => {
        const cache = Schema.decodeUnknownOption(ReleaseListCache)(value);
        if (Option.isNone(cache) || cache.value.url !== url)
          return Option.none();
        const { fetchedAt, etag = "", retryAt, body } = cache.value;
        const fetched = parseRfc3339(fetchedAt);
        return body === undefined || fetched === undefined
          ? Option.none()
          : Option.some({
              url,
              fetchedAt: fetched,
              etag,
              retryAt: parseRfc3339(retryAt ?? "") ?? 0,
              body,
            });
      });

    // Best effort: a missing copy only costs the next check a full request.
    const keepReleaseList = (kept: Kept, pid: number) =>
      writeShared(
        releaseListPath,
        `${JSON.stringify(
          {
            url: kept.url,
            fetchedAt: new Date(kept.fetchedAt).toISOString(),
            ...(kept.etag === "" ? {} : { etag: kept.etag }),
            retryAt: new Date(kept.retryAt).toISOString(),
            body: kept.body,
          },
          null,
          2,
        )}\n`,
        pid,
      ).pipe(Effect.ignore);

    // A 304 is free of the rate limit, hence the ETag. While rate-limited, the
    // stale copy answers rather than an error in Settings.
    const fetchReleaseList = Effect.fn("Updater.fetchReleaseList")(function* (
      input: UpdateInput,
    ) {
      const { running } = input;
      const url = releaseListUrl(input);
      const failed = feedFailed("release-list");
      const cached = Option.getOrUndefined(yield* readReleaseListCache(url));
      const now = yield* Clock.currentTimeMillis;
      // A fetch "later" than now, or a backoff past any limit, is from before
      // the clock stepped back, and answers for nothing.
      const fresh =
        input.unkept !== true &&
        cached !== undefined &&
        cached.fetchedAt <= now &&
        now < cached.fetchedAt + RELEASE_LIST_MAX_AGE;
      const backingOff =
        cached !== undefined &&
        now < cached.retryAt &&
        cached.retryAt <= now + RATE_LIMIT_WAIT_MAX;
      const kept = (confirmed: boolean) =>
        Effect.map(releasesOf(cached?.body), (releases) => ({
          releases,
          confirmed,
        }));
      if (cached !== undefined && (fresh || backingOff)) {
        return yield* kept(false);
      }
      const deadline = yield* deadlineIn(FEED_TIMEOUT);
      const response = yield* send(
        githubRequest(url, running, cached?.etag),
        deadline,
        (cause) => failed("unreachable", { cause }),
      );
      if (response.status !== 200) yield* discard(response, deadline);
      if (response.status === 304 && cached !== undefined) {
        yield* keepReleaseList(
          { ...cached, fetchedAt: now, retryAt: 0 },
          running.pid,
        );
        return yield* kept(true);
      }
      if (
        isRateLimited(
          response.status,
          header(response, "x-ratelimit-remaining"),
        )
      ) {
        const retryAt = rateLimitReset(
          {
            reset: header(response, "x-ratelimit-reset"),
            retryAfter: header(response, "retry-after"),
          },
          now,
        );
        if (cached === undefined) return yield* new RateLimited({ retryAt });
        yield* keepReleaseList({ ...cached, retryAt }, running.pid);
        return yield* kept(false);
      }
      if (response.status !== 200) {
        return yield* failed("status", { status: response.status });
      }
      const body = yield* jsonOf(response, deadline);
      const releases = yield* releasesOf(body);
      const etag = header(response, "etag") ?? "";
      yield* keepReleaseList(
        { url, fetchedAt: now, etag, retryAt: 0, body },
        running.pid,
      );
      return { releases, confirmed: true };
    });

    // Nothing for a 404: a tag with no release yet, or a stand-in that
    // serves only the list.
    const lookup = Effect.fnUntraced(function* (url: URL, running: Running) {
      const deadline = yield* deadlineIn(FEED_TIMEOUT);
      const response = yield* send(
        githubRequest(url.href, running),
        deadline,
        (cause) => listFailed("unreachable", { cause }),
      );
      if (response.status === 200) return yield* jsonOf(response, deadline);
      yield* discard(response, deadline);
      if (response.status === 404) return undefined;
      return yield* listFailed("status", { status: response.status });
    });

    // Found by its tags, which the release list's first page may no longer
    // hold. Both lookups sit beside the list as they do on GitHub, so a
    // stand-in serves them at the same paths. A tag whose release lacks its
    // asset gives way to the one before it.
    const bridgingRelease = Effect.fnUntraced(function* (
      input: UpdateInput,
      current: SemVer,
    ) {
      const { running } = input;
      const list = releaseListUrl(input);
      const refs = yield* lookup(
        new URL(`git/matching-refs/tags/v${current.major + 1}.0.`, list),
        running,
      );
      const tags = yield* Schema.decodeUnknownEffect(MatchingRefs)(
        refs ?? [],
      ).pipe(
        Effect.mapError((cause) => listFailed("malformed", { cause })),
        Effect.map((matching) => bridgingTags(current, matching)),
      );
      for (const tag of tags) {
        const release = yield* lookup(
          new URL(`releases/tags/${tag}`, list),
          running,
        );
        const picked = pickRelease(
          current,
          yield* releasesOf(release === undefined ? [] : [release]),
          running.arch,
        );
        if (picked !== undefined) return picked;
      }
      return undefined;
    });

    // The kept release list can lag a release an earlier run already staged,
    // so its answer never counts as "up to date" for anything destructive.
    // Neither does the update server's for a prerelease build, as it hides
    // prereleases.
    const queryFeed = Effect.fn("Updater.queryFeed")(function* (
      input: UpdateInput,
    ) {
      const current = parse(input.running.version) ?? ZERO_VERSION;
      const fromList = Effect.gen(function* () {
        const { releases, confirmed } = yield* fetchReleaseList(input);
        const onPage = pickRelease(current, releases, input.running.arch);
        if (!behind(current, releases)) return { release: onPage, confirmed };
        // Asked on every check: the first page says nothing of a release
        // further back gaining its asset.
        const bridge = yield* bridgingRelease(input, current);
        return { release: bridge ?? onPage, confirmed };
      });
      // The update server only names the newest release. One this build
      // can't take says nothing of the ones it can.
      const fromServer = Effect.map(queryUpdateServer(input), (release) =>
        release !== undefined &&
        !mayUpdate(release.version, input.running.version)
          ? { release: undefined, confirmed: false }
          : { release, confirmed: current.prerelease.length === 0 },
      );
      if (releaseListUrl(input) === "") return yield* fromServer;
      if (updateServerUrl(input) === "") return yield* fromList;
      return yield* fromList.pipe(
        Effect.catch((listFailure) =>
          fromServer.pipe(Effect.mapError(() => listFailure)),
        ),
      );
    });

    return { updates, send, queryFeed };
  });

export type FeedsArea = Effect.Success<ReturnType<typeof makeFeeds>>;
