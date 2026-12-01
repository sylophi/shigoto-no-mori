import { mkdtemp, open as openFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import type * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import { messageOf } from "@shigomori/engine/errorDocument";
import { errnoWords } from "@shigomori/engine/platformErrors";
import {
  type SyncCapture,
  SyncCaptureSchema,
  SyncBundleRefSchema,
  SyncPullProgressSchema,
  SyncPullWorktreePayloadSchema,
} from "@shigomori/contracts/modules/sync";
import { CHANNEL_MAX_WRITE_BYTES } from "@shigomori/contracts/modules/link";
import type { ChannelEndpoint, ChannelHandle } from "@shigomori/contracts/link";
import type { HandlerContext } from "@shared/ipc/transport";
import {
  CommitHashSchema,
  GitRefNameSchema,
  type Project,
} from "@shigomori/contracts/schemas";
import { strict } from "@shigomori/contracts/schemas/strict";
import * as Engine from "@host/lib/Engine";
import * as Bundle from "@shigomori/engine/Bundle";
import * as Dirty from "@shigomori/engine/Dirty";
import * as Git from "@shigomori/engine/Git";
import { PeerReach, peerChannelsFor, peerSyncFor } from "@host/ipc/PeerReach";
import { mintHexId } from "@host/lib/hexId";
import {
  defaultBranchOf,
  findProjectAndWorktree,
  handedCloneUrl,
} from "@host/lib/projects";
import * as Moves from "@host/lib/sync/Moves";
import { requireChannels } from "@host/socket/channelStreams";

type SourceServices = Engine.Services | ChildProcessSpawner.ChildProcessSpawner;

const LINK_GONE = "the other device went away mid-transfer";
const OUT_OF_TURN = "the other device answered out of turn";

const MAX_LINE_BYTES = 1 << 20;
const jsonLine = (message: unknown) =>
  Buffer.from(`${JSON.stringify(message)}\n`, "utf8");

class LinkError extends Schema.TaggedError<LinkError>()("LinkError", {
  reason: Schema.String,
}) {
  override get message(): string {
    return this.reason;
  }
}

export type Link = {
  read: Effect.Effect<unknown, LinkError>;
  readBytes<E, R>(
    bytes: number,
    sink: (piece: Buffer) => Effect.Effect<void, E, R>,
  ): Effect.Effect<void, LinkError | E, R>;
  write(message: unknown): Effect.Effect<void, LinkError>;
  writeBytes(bytes: Uint8Array): Effect.Effect<void, LinkError>;
  // Queues without backpressure, dropping frames if the channel is full.
  post(message: unknown): void;
  end(): void;
  reset(): void;
  // Completes only on remote reset or an already-closed handle, not on clean
  // end or local reset.
  closed: Deferred.Deferred<void>;
};

function attachLink(
  attach: (endpoint: ChannelEndpoint) => ChannelHandle,
): Link {
  const pending: { data: Buffer; consumed: () => void }[] = [];
  let ended = false;
  let failure: LinkError | null = null;
  let arrived: (() => void) | null = null;
  const writable = new Set<() => void>();
  const wake = (): void => {
    const waiting = arrived;
    arrived = null;
    waiting?.();
  };
  const closed = Deferred.makeUnsafe<void>();
  const wakeWriters = (): void => {
    for (const waiter of writable) waiter();
    writable.clear();
  };
  const fail = (error: LinkError): void => {
    failure ??= error;
    wake();
    wakeWriters();
  };
  const gone = () => new LinkError({ reason: LINK_GONE });
  const handle = attach({
    onData(data, consumed) {
      pending.push({
        data: Buffer.from(data.buffer, data.byteOffset, data.byteLength),
        consumed,
      });
      wake();
    },
    onEnd() {
      ended = true;
      wake();
    },
    onReset() {
      Deferred.doneUnsafe(closed, Exit.void);
      fail(gone());
    },
    onWritable: wakeWriters,
  });
  if (!handle.open) {
    Deferred.doneUnsafe(closed, Exit.void);
    fail(gone());
  }
  const arrival = Effect.callback<void>((resume) => {
    const waiting = () => resume(Effect.void);
    arrived = waiting;
    return Effect.sync(() => {
      if (arrived === waiting) arrived = null;
    });
  });
  const writeBytes = (bytes: Uint8Array): Effect.Effect<void, LinkError> =>
    Effect.suspend(() => {
      if (failure !== null) return Effect.fail(failure);
      if (!handle.open) return Effect.fail(gone());
      if (handle.write(bytes)) return Effect.void;
      return Effect.callback<void, LinkError>((resume) => {
        const waiting = () =>
          resume(failure === null ? Effect.void : Effect.fail(failure));
        writable.add(waiting);
        return Effect.sync(() => writable.delete(waiting));
      });
    });

  const read = Effect.gen(function* () {
    const parts: Buffer[] = [];
    let size = 0;
    for (;;) {
      if (failure !== null) return yield* failure;
      const head = pending[0];
      if (head === undefined) {
        if (ended) {
          if (size === 0) return null;
          return yield* new LinkError({
            reason: "the other device ended the transfer mid-message",
          });
        }
        yield* arrival;
        continue;
      }
      const newline = head.data.indexOf(0x0a);
      const take = newline === -1 ? head.data.length : newline + 1;
      parts.push(head.data.subarray(0, take));
      size += take;
      if (take === head.data.length) {
        pending.shift();
        head.consumed();
      } else {
        head.data = head.data.subarray(take);
      }
      if (newline !== -1) {
        const line = Buffer.concat(parts, size)
          .subarray(0, size - 1)
          .toString("utf8");
        return yield* Effect.try({
          try: (): unknown => JSON.parse(line),
          catch: () =>
            new LinkError({ reason: "the other device sent a broken message" }),
        });
      }
      if (size > MAX_LINE_BYTES) {
        return yield* new LinkError({
          reason: "the other device sent an oversized message",
        });
      }
    }
  });

  const readBytes = <E, R>(
    bytes: number,
    sink: (piece: Buffer) => Effect.Effect<void, E, R>,
  ) =>
    Effect.gen(function* () {
      let left = bytes;
      while (left > 0) {
        if (failure !== null) return yield* failure;
        const head = pending[0];
        if (head === undefined) {
          if (ended) {
            return yield* new LinkError({
              reason: "the other device ended the transfer mid-bundle",
            });
          }
          yield* arrival;
          continue;
        }
        const take = Math.min(left, head.data.length);
        const whole = take === head.data.length;
        const piece = head.data.subarray(0, take);
        if (whole) pending.shift();
        else head.data = head.data.subarray(take);
        // Call consumed() after sink so slow disk I/O applies backpressure.
        yield* sink(piece);
        if (whole) head.consumed();
        left -= take;
      }
    });

  return {
    read,
    readBytes,
    write: (message) => writeBytes(jsonLine(message)),
    writeBytes,
    post(message) {
      if (failure !== null || !handle.open) return;
      handle.write(jsonLine(message));
    },
    end: () => handle.end(),
    reset() {
      handle.reset();
      fail(gone());
    },
    closed,
  };
}

export function attachLinkFarEnd(ctx: HandlerContext, channelId: string): Link {
  const channels = requireChannels(ctx, channelId);
  return attachLink((endpoint) => channels.attach(channelId, endpoint));
}

const AskSchema = Schema.Union([
  strict(
    Schema.Struct({
      ask: Schema.Literal("tip"),
      branch: SyncPullWorktreePayloadSchema.struct.fields.branch,
    }),
  ),
  strict(Schema.Struct({ ask: Schema.Literal("capture") })),
  strict(Schema.Struct({ ask: Schema.Literal("clone") })),
  strict(
    Schema.Struct({
      ask: Schema.Literal("bundle"),
      refs: Schema.Array(SyncBundleRefSchema).check(
        Schema.isBetweenLength(1, 64),
      ),
      haves: Schema.Array(CommitHashSchema).check(Schema.isMaxLength(256)),
    }),
  ),
]);
const progressFields = SyncPullProgressSchema.struct.fields;
const ProgressFrameSchema = strict(
  Schema.Struct({
    step: progressFields.step,
    bytes: progressFields.bytes,
    totalBytes: progressFields.totalBytes,
    createPhase: progressFields.createPhase,
    worktreeId: progressFields.worktreeId,
  }),
);
export type ProgressFrame = typeof ProgressFrameSchema.Type;
const RequestSchema = Schema.Union([
  AskSchema,
  strict(Schema.Struct({ progress: ProgressFrameSchema })),
]);

const BundleAnswerSchema = strict(
  Schema.Struct({
    bundle: strict(Schema.Struct({ bytes: Schema.Natural })),
  }),
);
const AnswerSchema = Schema.Union([
  strict(Schema.Struct({ ok: Schema.Unknown })),
  strict(Schema.Struct({ error: Schema.String })),
  BundleAnswerSchema,
]);
const TipAnswerSchema = strict(
  Schema.Struct({
    commit: Schema.NullOr(CommitHashSchema),
  }),
);
const CloneFactsSchema = strict(
  Schema.Struct({
    branch: GitRefNameSchema,
    ref: SyncBundleRefSchema,
    remoteUrl: Schema.NullOr(Schema.String),
  }),
);
type CloneFacts = typeof CloneFactsSchema.Type;
const decodeRequest = Schema.decodeUnknownSync(RequestSchema);
const decodeAnswer = Schema.decodeUnknownSync(AnswerSchema);
const decodeTipAnswer = Schema.decodeUnknownSync(TipAnswerSchema);
const decodeCapture = Schema.decodeUnknownSync(SyncCaptureSchema);
const decodeCloneFacts = Schema.decodeUnknownSync(CloneFactsSchema);

export function landingRefOf(ref: string): string {
  if (ref.startsWith("refs/shigomori/")) return ref;
  return Bundle.incomingRef(
    ref.startsWith("refs/heads/")
      ? ref.slice("refs/heads/".length)
      : ref.slice("refs/".length),
  );
}

function coalescedProgress(
  totalBytes: number,
  onProgress: ((bytes: number, totalBytes: number) => void) | undefined,
): (bytes: number) => void {
  let lastMark = 0;
  let lastAt = performance.now();
  return (bytes) => {
    if (onProgress === undefined) return;
    const mark = Math.floor((bytes / Math.max(1, totalBytes)) * 200);
    const now = performance.now();
    const final = bytes >= totalBytes;
    if (!final && mark === lastMark && now - lastAt < 100) return;
    lastMark = mark;
    lastAt = now;
    onProgress(bytes, totalBytes);
  };
}

export type SourceFacts<R = SourceServices> = {
  tip(branch: string): Effect.Effect<string | null, unknown, R>;
  capture: Effect.Effect<SyncCapture, unknown, R>;
};

export function localSource(project: Project, worktreeId: string): SourceFacts {
  return {
    tip: (branch) =>
      Effect.flatMap(Git.Git, (git) =>
        git.refTip(project.path, `refs/heads/${branch}`),
      ).pipe(Effect.map(Option.getOrNull)),
    capture: Effect.gen(function* () {
      const capture = yield* Engine.asCall(
        Engine.changing(
          Effect.gen(function* () {
            const { worktree } = yield* findProjectAndWorktree(
              project.id,
              worktreeId,
            );
            return yield* (yield* Dirty.Dirty).capture({
              projectPath: project.path,
              worktreePath: worktree.path,
              worktreeId: worktree.id,
            });
          }),
          { projectId: project.id, worktreeId },
        ),
      );
      if (!capture.captured) return { captured: false };
      return {
        captured: true,
        commit: capture.commit,
        tree: yield* (yield* Git.Git).treeOf(project.path, capture.commit),
      } satisfies SyncCapture;
    }),
  };
}

class BrokenLink extends Schema.TaggedError<BrokenLink>()("BrokenLink", {
  reason: Schema.String,
}) {
  override get message(): string {
    return this.reason;
  }
}

// Avoid forwarding error.message, which can leak local paths to the peer.
const codeWords = (error: unknown) =>
  Predicate.hasProperty(error, "code")
    ? `error ${String(error.code)}`
    : "an unexpected file error";

const onFiles = <A>(what: string, step: () => Promise<A>) =>
  Effect.tryPromise({
    try: step,
    catch: (error) =>
      new LinkError({
        reason: `Couldn't ${what}: ${errnoWords(error, codeWords(error))}.`,
      }),
  });

const inTempDir = <A, E, R>(
  prefix: string,
  use: (dir: string) => Effect.Effect<A, E, R>,
) =>
  Effect.acquireUseRelease(
    onFiles("make the transfer's temporary folder", () =>
      mkdtemp(join(tmpdir(), prefix)),
    ),
    use,
    (dir) =>
      Effect.promise(() =>
        rm(dir, { recursive: true, force: true }).catch(() => {}),
      ),
  );

const sendBundle = (
  link: Link,
  project: Project,
  refs: readonly string[],
  haves: readonly string[],
  onProgress: (bytes: number, totalBytes: number) => void,
) =>
  inTempDir("sm-sync-", (dir) =>
    Effect.gen(function* () {
      const path = join(dir, "transfer.bundle");
      const bytes = yield* Engine.asCall(
        Effect.flatMap(Bundle.Bundle, (bundle) =>
          bundle.create(project.path, path, [...refs], [...haves]),
        ),
      );
      onProgress(0, bytes);
      const report = coalescedProgress(bytes, onProgress);
      yield* Effect.acquireUseRelease(
        onFiles("read the bundle", () => openFile(path, "r")),
        (file) =>
          Effect.gen(function* () {
            yield* link.write({ bundle: { bytes } });
            for (let offset = 0; offset < bytes;) {
              // Allocate per chunk because the channel retains unwritten
              // buffers.
              const piece = Buffer.allocUnsafe(
                Math.min(CHANNEL_MAX_WRITE_BYTES, bytes - offset),
              );
              const { bytesRead } = yield* onFiles("read the bundle", () =>
                file.read(piece, 0, piece.length, offset),
              );
              if (bytesRead === 0) {
                return yield* new LinkError({
                  reason: "the bundle shrank while sending",
                });
              }
              yield* link.writeBytes(piece.subarray(0, bytesRead));
              offset += bytesRead;
              report(offset);
            }
          }).pipe(
            // Header is already on the wire, so any mid-stream failure must
            // break the link.
            Effect.catchCause((cause) =>
              Cause.hasInterruptsOnly(cause)
                ? Effect.interrupt
                : Effect.fail(
                    new BrokenLink({
                      reason: Option.match(Cause.findErrorOption(cause), {
                        onNone: () => "the bundle stopped short",
                        onSome: messageOf,
                      }),
                    }),
                  ),
            ),
          ),
        (file) => Effect.promise(() => file.close().catch(() => {})),
      );
    }),
  );

const answerAsk = (
  link: Link,
  project: Project,
  facts: SourceFacts,
  ask: typeof AskSchema.Type,
  onBundleProgress: (bytes: number, totalBytes: number) => void,
) => {
  switch (ask.ask) {
    case "tip":
      return Effect.flatMap(facts.tip(ask.branch), (commit) =>
        link.write({ ok: { commit } }),
      );
    case "capture":
      return Effect.flatMap(facts.capture, (capture) =>
        link.write({ ok: capture }),
      );
    case "clone":
      return Effect.flatMap(cloneFactsOf(project), (clone) =>
        link.write({ ok: clone }),
      );
    case "bundle":
      return sendBundle(link, project, ask.refs, ask.haves, onBundleProgress);
  }
};

const serveSource = (
  link: Link,
  project: Project,
  worktreeId: string,
  opts: {
    onProgress?: (frame: ProgressFrame) => void;
    failure?: { error?: unknown };
  } = {},
) => {
  const local = localSource(project, worktreeId);
  return Effect.gen(function* () {
    let bundleStep: "clone" | "transfer" = "transfer";
    const git = yield* Git.Git;
    const serving = yield* Effect.scope;
    const facts: SourceFacts = {
      ...local,
      capture: Effect.tap(local.capture, ({ commit }) =>
        commit === undefined
          ? Effect.void
          : Scope.addFinalizer(
              serving,
              Effect.ignore(
                git.deleteRef(project.path, Dirty.dirtyRef(worktreeId), commit),
              ),
            ),
      ),
    };
    for (;;) {
      const message = yield* link.read;
      if (message === null) {
        link.end();
        return;
      }
      const request = yield* Effect.try({
        try: () => decodeRequest(message),
        catch: () =>
          new LinkError({ reason: "the other device asked something else" }),
      });
      if ("progress" in request) {
        bundleStep = request.progress.step === "clone" ? "clone" : "transfer";
        opts.onProgress?.(request.progress);
        continue;
      }
      if (request.ask === "bundle") opts.onProgress?.({ step: bundleStep });
      yield* answerAsk(link, project, facts, request, (bytes, totalBytes) =>
        opts.onProgress?.({ step: bundleStep, bytes, totalBytes }),
      ).pipe(
        Effect.withSpan("SourceLink.answer", {
          attributes: { ask: request.ask },
        }),
        // Reply to defects too so the peer does not hang waiting for an answer.
        Effect.catchCause(
          (cause): Effect.Effect<void, LinkError | BrokenLink> => {
            if (Cause.hasInterruptsOnly(cause)) return Effect.interrupt;
            const error = Cause.squash(cause);
            if (error instanceof BrokenLink) return Effect.fail(error);
            if (opts.failure !== undefined) opts.failure.error ??= error;
            // Redact defect messages so local paths do not leak to the peer.
            return Option.isSome(Cause.findErrorOption(cause))
              ? link.write({ error: messageOf(error) })
              : Effect.logError("[sync] a source step failed", cause).pipe(
                  Effect.andThen(
                    link.write({
                      error:
                        "The other device hit an unexpected error answering this.",
                    }),
                  ),
                );
          },
        ),
      );
    }
  }).pipe(
    Effect.tapError(() => Effect.sync(() => link.reset())),
    Effect.scoped,
  );
};

export const serveOpened = Effect.fn("SourceLink.serveOpened")(function* (
  ctx: HandlerContext,
  input: { projectId: string; worktreeId: string; channelId: string },
) {
  const link = attachLinkFarEnd(ctx, input.channelId);
  const { project, worktree } = yield* findProjectAndWorktree(
    input.projectId,
    input.worktreeId,
  ).pipe(Effect.tapError(() => Effect.sync(() => link.reset())));
  const serving = serveSource(link, project, worktree.id).pipe(
    Effect.onInterrupt(() => Effect.sync(() => link.reset())),
    Effect.ignore,
  );
  const moves = yield* Moves.Moves;
  yield* ctx.callerDeviceId === undefined
    ? moves.fork(serving)
    : moves.serve(ctx.callerDeviceId, serving);
});

const cloneFactsOf = (project: Project) =>
  Effect.map(
    Effect.all([defaultBranchOf(project), handedCloneUrl(project.path)], {
      concurrency: 2,
    }),
    ([{ ref, branch }, remoteUrl]): CloneFacts => ({
      branch,
      // ref equals branch only when defaultBranchOf returned a local branch.
      ref: ref === branch ? `refs/heads/${branch}` : `refs/remotes/${ref}`,
      remoteUrl,
    }),
  );

export const offer = <T, E, R, R2 = never>(
  deviceId: string,
  project: Project,
  worktreeId: string,
  openOnPeer: (channelId: string) => Effect.Effect<T, E, R>,
  onProgress?: (frame: ProgressFrame) => void,
  onLate?: (answer: T) => Effect.Effect<unknown, never, R2>,
) =>
  Effect.gen(function* () {
    const channelId = mintHexId();
    const mux = yield* peerChannelsFor(deviceId);
    const link = yield* Effect.acquireRelease(
      Effect.sync(() =>
        attachLink((endpoint) => mux.attach(channelId, endpoint)),
      ),
      (opened, exit) =>
        Effect.sync(() => {
          if (Exit.isFailure(exit)) opened.reset();
          opened.end();
        }),
    );
    const failure: { error?: unknown } = {};
    yield* Effect.forkScoped(
      Effect.ignore(
        serveSource(link, project, worktreeId, { onProgress, failure }),
      ),
    );
    const moves = yield* Moves.Moves;
    const answering = yield* moves.fork(openOnPeer(channelId));
    return yield* Fiber.join(answering).pipe(
      Effect.onInterrupt(() =>
        onLate === undefined
          ? Effect.void
          : Effect.asVoid(
              moves.fork(
                Fiber.join(answering).pipe(
                  Effect.flatMap(onLate),
                  Effect.ignore,
                ),
              ),
            ),
      ),
      Effect.mapError((error) =>
        failure.error === undefined ? error : failure.error,
      ),
    );
  }).pipe(Effect.scoped);

type UnpackTarget = Project | { path: string };

export type WorktreeSource = SourceFacts<never> & {
  cloneFacts: Effect.Effect<CloneFacts, unknown>;
  fetch(input: {
    refs: readonly string[];
    haves: readonly string[];
    into: UnpackTarget;
    onProgress?: (bytes: number, totalBytes: number) => void;
  }): Effect.Effect<
    { fetched: { ref: string; commit: string }[] },
    unknown,
    SourceServices
  >;
  report(frame: ProgressFrame): void;
};

function askSource(
  linkOf: Effect.Effect<Link, unknown>,
  relay: ((frame: ProgressFrame) => void) | null,
): WorktreeSource {
  const answer = (link: Link, message: unknown) =>
    Effect.gen(function* () {
      yield* link.write(message);
      const reply = yield* link.read;
      if (reply === null) return yield* new LinkError({ reason: LINK_GONE });
      const parsed = yield* Effect.try({
        try: () => decodeAnswer(reply),
        catch: () => new LinkError({ reason: OUT_OF_TURN }),
      });
      if ("error" in parsed) {
        return yield* new LinkError({ reason: parsed.error });
      }
      return parsed;
    });
  const ask = <T>(message: unknown, decodeOk: (ok: unknown) => T) =>
    Effect.gen(function* () {
      const parsed = yield* answer(yield* linkOf, message);
      if (!("ok" in parsed)) {
        return yield* new LinkError({ reason: OUT_OF_TURN });
      }
      return yield* Effect.try({
        try: () => decodeOk(parsed.ok),
        catch: () => new LinkError({ reason: OUT_OF_TURN }),
      });
    });
  return {
    tip: (branch) =>
      Effect.map(
        ask({ ask: "tip", branch }, decodeTipAnswer),
        (tip) => tip.commit,
      ),
    capture: ask({ ask: "capture" }, decodeCapture),
    cloneFacts: ask({ ask: "clone" }, decodeCloneFacts),
    fetch: ({ refs, haves, into, onProgress }) =>
      Effect.gen(function* () {
        const link = yield* linkOf;
        const parsed = yield* answer(link, { ask: "bundle", refs, haves });
        if (!("bundle" in parsed)) {
          return yield* new LinkError({ reason: OUT_OF_TURN });
        }
        const { bytes } = parsed.bundle;
        onProgress?.(0, bytes);
        const report = coalescedProgress(bytes, onProgress);
        return yield* inTempDir("sm-sync-recv-", (dir) =>
          Effect.gen(function* () {
            const path = join(dir, "incoming.bundle");
            yield* Effect.acquireUseRelease(
              onFiles("write the incoming bundle", () => openFile(path, "w")),
              (file) => {
                let received = 0;
                return link.readBytes(bytes, (piece) =>
                  onFiles("write the incoming bundle", async () => {
                    await file.write(piece);
                    received += piece.length;
                    report(received);
                  }),
                );
              },
              (file) => Effect.promise(() => file.close()),
            );
            const fetched = yield* Engine.asCall(
              Engine.changing(
                Effect.flatMap(Bundle.Bundle, (bundle) =>
                  bundle.unpack(
                    into.path,
                    path,
                    refs.map((ref) => `${ref}:${landingRefOf(ref)}`),
                  ),
                ),
                "id" in into ? { projectId: into.id } : {},
              ),
            );
            return { fetched: [...fetched] };
          }),
        );
      }),
    report(frame) {
      relay?.(frame);
    },
  };
}

export const peerSource = (
  deviceId: string,
  worktree: { projectId: string; worktreeId: string },
) =>
  Effect.gen(function* () {
    const reach = yield* PeerReach;
    let attached: Link | undefined;
    // Attach before calling openSource so the peer's first bytes have a
    // receiver.
    const open = Effect.gen(function* () {
      const channelId = mintHexId();
      const mux = yield* peerChannelsFor(deviceId);
      const link = attachLink((endpoint) => mux.attach(channelId, endpoint));
      attached = link;
      yield* peerSyncFor(deviceId)
        .openSource({ ...worktree, channelId })
        .pipe(Effect.tapError(() => Effect.sync(() => link.reset())));
      return link;
    }).pipe(Effect.provideService(PeerReach, reach));
    const linkOf = yield* Effect.cached(open);
    // Reset via the captured handle so cancellation does not wait on
    // openSource.
    yield* Effect.addFinalizer((exit) =>
      Effect.sync(() => {
        if (Exit.isSuccess(exit)) attached?.end();
        else attached?.reset();
      }),
    );
    return askSource(linkOf, null);
  });

export const linkSource = (link: Link) =>
  Effect.acquireRelease(
    Effect.sync(() =>
      // Skip byte counts because serveSource emits them while sending.
      askSource(Effect.succeed(link), (frame) => {
        if (frame.bytes === undefined) link.post({ progress: frame });
      }),
    ),
    (_, exit) =>
      Effect.sync(() => {
        if (Exit.isSuccess(exit)) link.end();
        else link.reset();
      }),
  );
