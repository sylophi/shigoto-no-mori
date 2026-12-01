import { randomUUID } from "node:crypto";
import type * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FiberSet from "effect/FiberSet";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { messageOf } from "@shigomori/engine/errorDocument";
import * as FileSync from "@host/fileSync/FileSync";
import type { MirrorCreateInput } from "@host/mirror/MirrorEngine";
import {
  mirrorEngineBlocker,
  type MirrorDaemonStatus,
  type MirrorSessionRaw,
  MirrorSessionRawSchema,
} from "@shigomori/contracts/modules/mirror";
import { BACKOFF_LADDER_MS, restartSchedule } from "@shared/remote/ladder";
import { MIRROR_GATEWAY_TOKEN_ENV, MirrorGateway } from "./MirrorGateway";

export class MirrorDaemonError extends Schema.TaggedError<MirrorDaemonError>()(
  "MirrorDaemonError",
  {
    op: Schema.String,
    reason: Schema.Literals([
      "not-running",
      "exited",
      "stopped",
      "timed-out",
      "malformed",
      "refused",
    ]),
    detail: Schema.optional(Schema.String),
  },
) {
  override get message(): string {
    switch (this.reason) {
      case "not-running":
        return this.detail ?? "The mirror daemon is not running yet.";
      case "exited":
        return "mirror daemon exited";
      case "stopped":
        return "mirror daemon stopped";
      case "timed-out":
        return `mirror ${this.op} timed out`;
      case "malformed":
        return "mirror daemon sent a malformed response";
      case "refused":
        return this.detail ?? `mirror ${this.op} failed`;
    }
  }
}

const DaemonEventSchema = Schema.Union([
  Schema.Struct({ event: Schema.Literal("ready") }),
  Schema.Struct({
    event: Schema.Literal("state"),
    sessions: Schema.Array(MirrorSessionRawSchema),
  }),
]);
type DaemonEvent = typeof DaemonEventSchema.Type;
const decodeDaemonEvent = Schema.decodeUnknownResult(DaemonEventSchema);
const KNOWN_EVENTS: ReadonlySet<string> = new Set(
  DaemonEventSchema.members.map((member) => member.fields.event.literal),
);

const LineSchema = Schema.fromJsonString(Schema.Unknown);
const decodeLine = Schema.decodeUnknownResult(LineSchema);
const LineEnvelopeSchema = Schema.Struct({
  event: Schema.optional(Schema.Unknown),
  id: Schema.optional(
    Schema.String.pipe(Schema.catchDecoding(() => Effect.succeedNone)),
  ),
});
const decodeEnvelope = Schema.decodeUnknownResult(LineEnvelopeSchema);

const DaemonResponseSchema = Schema.Struct({
  id: Schema.String,
  ok: Schema.Boolean,
  session: Schema.optional(Schema.String),
  error: Schema.optional(Schema.String),
});
type DaemonResponse = typeof DaemonResponseSchema.Type;
const decodeDaemonResponse = Schema.decodeUnknownResult(DaemonResponseSchema);

// Caps repeated crash retries at 30s while resetting after a healthy run.
const RESTART_LADDER_MS: readonly [number, ...number[]] = [
  ...BACKOFF_LADDER_MS,
  30_000,
];
// Create blocks on remote process spawn and Mutagen handshake.
const REQUEST_TIMEOUT_MS = 120_000;
// Wait this long for a snapshot to confirm whether a timed-out create
// succeeded.
const READ_BACK_MS = 30_000;
const HALT_GRACE_MS = 3_000;
const CREATE_LABEL = "createToken";

export class MirrorDaemon extends Context.Service<
  MirrorDaemon,
  {
    readonly status: Effect.Effect<MirrorDaemonStatus>;
    readonly failure: Effect.Effect<string | undefined>;
    readonly sessions: Effect.Effect<readonly MirrorSessionRaw[]>;
    readonly fresh: Effect.Effect<boolean>;
    readonly changes: Stream.Stream<void>;
    readonly create: (
      input: MirrorCreateInput,
    ) => Effect.Effect<string, MirrorDaemonError>;
    readonly terminate: (
      session: string,
    ) => Effect.Effect<string, MirrorDaemonError>;
    readonly pause: (
      session: string,
    ) => Effect.Effect<string, MirrorDaemonError>;
    readonly resume: (
      session: string,
    ) => Effect.Effect<string, MirrorDaemonError>;
  }
>()("sm/host/MirrorDaemon") {}

export interface Options {
  readonly dataDir: () => string;
}

const encoder = new TextEncoder();

const make = (options: Options) =>
  Effect.gen(function* () {
    const fileSync = yield* FileSync.FileSync;
    const gateway = yield* MirrorGateway;
    const status = yield* Ref.make<MirrorDaemonStatus>("stopped");
    const failure = yield* Ref.make<string | undefined>(undefined);
    const lastSaid = yield* Ref.make<string | undefined>(undefined);
    const sessions = yield* Ref.make<readonly MirrorSessionRaw[]>([]);
    const fresh = yield* Ref.make(false);
    // Tokens from failed creates. Any session arriving later with one is
    // terminated.
    const abandoned = new Set<string>();
    const stdin = yield* Ref.make(
      Option.none<Queue.Queue<Uint8Array, Cause.Done>>(),
    );
    const pending = new Map<
      string,
      {
        readonly op: string;
        readonly response: Deferred.Deferred<DaemonResponse, MirrorDaemonError>;
      }
    >();
    let nextRequestId = 1;
    const runInScope = yield* FiberSet.makeRuntime<never>();

    // Replay last change so subscribers attached after startup still get the
    // initial snapshot.
    const changes = yield* PubSub.unbounded<void>({ replay: 1 });
    // Registered first so it runs last and the final stopped status still
    // publishes.
    yield* Effect.addFinalizer(() => PubSub.shutdown(changes));
    const changed = Effect.asVoid(PubSub.publish(changes, undefined));

    const setStatus = (next: MirrorDaemonStatus) =>
      Ref.getAndSet(status, next).pipe(
        Effect.flatMap((previous) =>
          previous === next ? Effect.void : changed,
        ),
      );
    const failed = (why: string) =>
      Effect.gen(function* () {
        const previous = yield* Ref.getAndSet(failure, why);
        if ((yield* Ref.get(status)) !== "failing") {
          return yield* setStatus("failing");
        }
        if (previous !== why) yield* changed;
      });
    const starting = Ref.get(status).pipe(
      Effect.flatMap((current) =>
        current === "failing" ? Effect.void : setStatus("starting"),
      ),
    );

    const failAllPending = (reason: "exited" | "stopped") =>
      Effect.forEach(
        [...pending],
        ([id, { op, response }]) => {
          pending.delete(id);
          return Deferred.fail(response, new MirrorDaemonError({ op, reason }));
        },
        { discard: true },
      );

    // Deduplicate repeated protocol-error logs per line kind until a valid line
    // succeeds.
    const lastRejection = new Map<string, string>();

    const rejectLine = (kind: string, line: string, reason: string) =>
      Effect.suspend(() => {
        if (lastRejection.get(kind) === reason) return Effect.void;
        lastRejection.set(kind, reason);
        return Effect.logWarning(
          `[mirror] daemon line dropped, off the protocol: ${reason}: ${line.slice(0, 200)}`,
        );
      });

    const handleEvent = (event: DaemonEvent) => {
      switch (event.event) {
        case "ready":
          return Ref.set(failure, undefined).pipe(
            Effect.andThen(setStatus("running")),
          );
        case "state":
          return Ref.set(sessions, event.sessions).pipe(
            Effect.andThen(Ref.set(fresh, true)),
            Effect.andThen(changed),
            Effect.andThen(endAbandoned(event.sessions)),
          );
      }
    };

    const handleResponse = (response: DaemonResponse) => {
      // Empty id means the daemon could not parse the request envelope.
      if (response.id === "") {
        return Effect.logWarning(
          `[mirror] daemon refused a request: ${response.error ?? "unknown"}`,
        );
      }
      const waiting = pending.get(response.id);
      return waiting === undefined
        ? Effect.void
        : Deferred.succeed(waiting.response, response);
    };

    const handleLine = (line: string) =>
      Effect.suspend(() => {
        const doc = decodeLine(line);
        if (Result.isFailure(doc)) {
          return Effect.logWarning(
            `[mirror] daemon emitted a non-JSON line: ${line.slice(0, 200)}`,
          );
        }
        const envelope = decodeEnvelope(doc.success);
        if (Result.isFailure(envelope)) {
          return rejectLine("other", line, "not an object");
        }
        const { event, id } = envelope.success;
        const isEvent = "event" in envelope.success;
        if (Predicate.isString(event) && !KNOWN_EVENTS.has(event)) {
          return Effect.void;
        }
        const kind = isEvent ? String(event) : "response";
        const parsed: Result.Result<
          DaemonEvent | DaemonResponse,
          Schema.SchemaError
        > = isEvent
          ? decodeDaemonEvent(doc.success)
          : decodeDaemonResponse(doc.success);
        if (Result.isFailure(parsed)) {
          const reason = parsed.failure.message.replaceAll("\n", " ");
          const waiting = id === undefined ? undefined : pending.get(id);
          return rejectLine(kind, line, reason).pipe(
            Effect.andThen(
              waiting === undefined
                ? Effect.void
                : Deferred.fail(
                    waiting.response,
                    new MirrorDaemonError({
                      op: waiting.op,
                      reason: "malformed",
                    }),
                  ),
            ),
          );
        }
        lastRejection.delete(kind);
        return "event" in parsed.success
          ? handleEvent(parsed.success)
          : handleResponse(parsed.success);
      });

    const runOnce = Effect.gen(function* () {
      // Gateway binds asynchronously, so wait without marking the engine
      // unavailable.
      const listening = yield* gateway.listening;
      if (Option.isNone(listening)) {
        yield* Effect.logWarning(
          "[mirror] daemon waiting for the gateway: mirror gateway is not listening",
        );
        yield* starting;
        return;
      }
      const input = yield* Queue.unbounded<Uint8Array, Cause.Done>();
      yield* Ref.set(lastSaid, undefined);
      const spawned = yield* Effect.try(() => [
        "daemon",
        "--gateway",
        listening.value.address,
        "--data-dir",
        options.dataDir(),
      ]).pipe(
        Effect.flatMap((args) =>
          fileSync.spawn(args, {
            env: { [MIRROR_GATEWAY_TOKEN_ENV]: listening.value.token },
            stdin: Stream.fromQueue(input),
          }),
        ),
        Effect.result,
      );
      if (Result.isFailure(spawned)) {
        if (FileSync.isFileSyncUnavailable(spawned.failure)) {
          yield* setStatus("unavailable");
          return;
        }
        const why = messageOf(spawned.failure);
        yield* Effect.logWarning(`[mirror] daemon spawn failed: ${why}`);
        yield* failed(`couldn't start: ${why}`);
        return;
      }
      const child = spawned.success;
      // Close stdin so the daemon halts cleanly before the spawner kills it.
      // Windows has no SIGTERM, so a hard kill can leave Mutagen temp files
      // behind.
      yield* Effect.addFinalizer(() =>
        Queue.end(input).pipe(
          Effect.andThen(child.exitCode),
          Effect.timeoutOption(HALT_GRACE_MS),
          Effect.ignore,
        ),
      );
      yield* Ref.set(stdin, Option.some(input));
      yield* starting;
      yield* child.stderr.pipe(
        Stream.decodeText(),
        Stream.splitLines,
        Stream.filter((line) => line.trim() !== ""),
        Stream.runForEach((line) =>
          Ref.set(lastSaid, line.trim()).pipe(
            Effect.andThen(
              Effect.logWarning(`[mirror] daemon: ${line.trim()}`),
            ),
          ),
        ),
        Effect.ignore,
        Effect.forkScoped,
      );
      yield* child.stdout.pipe(
        Stream.decodeText(),
        Stream.splitLines,
        Stream.runForEach(handleLine),
        Effect.ignore,
      );
      const code = yield* child.exitCode.pipe(
        Effect.map((exit): number | null => exit),
        Effect.orElseSucceed(() => null),
      );
      yield* Ref.set(stdin, Option.none());
      yield* Ref.set(fresh, false);
      yield* failAllPending("exited");
      yield* Effect.logWarning(
        `[mirror] daemon exited unexpectedly (code ${code}), restarting`,
      );
      const said = yield* Ref.get(lastSaid);
      yield* failed(
        `stopped${code === null ? "" : ` with code ${code}`}${said === undefined ? "" : `: ${said}`}`,
      );
      yield* changed;
    }).pipe(
      Effect.scoped,
      // Route unexpected defects onto the restart ladder instead of killing the
      // supervisor.
      Effect.catchDefect((defect) =>
        Effect.logWarning(
          `[mirror] daemon run failed, restarting: ${messageOf(defect)}`,
        ).pipe(Effect.andThen(failed(`failed: ${messageOf(defect)}`))),
      ),
      Effect.timed,
      Effect.map(([duration]) => Duration.toMillis(duration)),
    );

    yield* Effect.addFinalizer(() =>
      Effect.gen(function* () {
        yield* Ref.set(stdin, Option.none());
        yield* Ref.set(fresh, false);
        yield* failAllPending("stopped");
        yield* setStatus("stopped");
      }),
    );
    yield* runOnce.pipe(
      Effect.repeat(restartSchedule(RESTART_LADDER_MS)),
      Effect.forkScoped,
    );

    const ask = (
      op: string,
      fields: Record<string, unknown>,
      timeoutMs: number,
    ) =>
      Effect.gen(function* () {
        // Register before checking status so a concurrent daemon exit fails
        // this request.
        const id = String(nextRequestId++);
        const deferred = yield* Deferred.make<
          DaemonResponse,
          MirrorDaemonError
        >();
        pending.set(id, { op, response: deferred });
        const current = yield* Ref.get(status);
        const input = yield* Ref.get(stdin);
        if (Option.isNone(input) || current !== "running") {
          pending.delete(id);
          return yield* new MirrorDaemonError({
            op,
            reason: "not-running",
            detail: mirrorEngineBlocker(
              current,
              undefined,
              yield* Ref.get(failure),
            ),
          });
        }
        yield* Queue.offer(
          input.value,
          encoder.encode(JSON.stringify({ id, op, ...fields }) + "\n"),
        );
        return yield* Deferred.await(deferred).pipe(
          Effect.timeoutOrElse({
            duration: timeoutMs,
            orElse: () =>
              Effect.fail(new MirrorDaemonError({ op, reason: "timed-out" })),
          }),
          Effect.ensuring(Effect.sync(() => pending.delete(id))),
        );
      });

    const request = (op: string, fields: Record<string, unknown>) =>
      Effect.gen(function* () {
        const response = yield* ask(op, fields, REQUEST_TIMEOUT_MS);
        if (!response.ok) {
          return yield* new MirrorDaemonError({
            op,
            reason: "refused",
            detail: response.error,
          });
        }
        return response.session ?? "";
      });

    const endAbandoned = (listed: readonly MirrorSessionRaw[]) =>
      Effect.sync(() => {
        for (const raw of listed) {
          const token = raw.labels[CREATE_LABEL];
          if (token === undefined || !abandoned.delete(token)) continue;
          runInScope(
            request("terminate", { session: raw.session }).pipe(
              Effect.catch((error) =>
                Effect.sync(() => abandoned.add(token)).pipe(
                  Effect.andThen(
                    Effect.logWarning(
                      `[mirror] could not end a session a failed create made: ${error.message}`,
                    ),
                  ),
                ),
              ),
            ),
          );
        }
      });

    const awaitFresh = Stream.fromPubSub(changes).pipe(
      Stream.filterEffect(() => Ref.get(fresh)),
      Stream.runHead,
      Effect.timeoutOption(READ_BACK_MS),
    );

    const create = Effect.fn("MirrorDaemon.create")(function* (
      input: MirrorCreateInput,
    ) {
      const token = randomUUID();
      return yield* request("create", {
        ...input,
        labels: { ...input.labels, [CREATE_LABEL]: token },
      }).pipe(
        // Only read back when the request outcome is unknown (timeout, exit, or
        // malformed reply).
        Effect.catchIf(
          (error) =>
            error.reason !== "refused" &&
            error.reason !== "not-running" &&
            error.reason !== "stopped",
          (error) =>
            Effect.gen(function* () {
              yield* awaitFresh;
              const made = (yield* Ref.get(sessions)).find(
                (raw) => raw.labels[CREATE_LABEL] === token,
              );
              if (made !== undefined) return made.session;
              abandoned.add(token);
              return yield* error;
            }),
        ),
      );
    });

    return MirrorDaemon.of({
      status: Ref.get(status),
      failure: Ref.get(status).pipe(
        Effect.flatMap((current) =>
          current === "failing" ? Ref.get(failure) : Effect.undefined,
        ),
      ),
      sessions: Ref.get(sessions),
      fresh: Ref.get(fresh),
      changes: Stream.fromPubSub(changes),
      create,
      terminate: Effect.fn("MirrorDaemon.terminate")((session: string) =>
        request("terminate", { session }),
      ),
      pause: Effect.fn("MirrorDaemon.pause")((session: string) =>
        request("pause", { session }),
      ),
      resume: Effect.fn("MirrorDaemon.resume")((session: string) =>
        request("resume", { session }),
      ),
    });
  });

export const layer = (options: Options) =>
  Layer.effect(MirrorDaemon, make(options));
