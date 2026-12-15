import * as Shells from "@shigomori/engine/Shells";
import {
  UnknownProjectError,
  UnknownTerminalError,
  UnknownWorktreeError,
} from "@shigomori/contracts/errors";
import type {
  GridSize,
  Terminal,
  TerminalEvent,
} from "@shigomori/contracts/schemas";
import { TERMINAL_ID_ENV } from "@shigomori/contracts/modules/control";
import { typedLines } from "@shigomori/contracts/typedLines";
import * as SavedTerminals from "@shigomori/engine/SavedTerminals";
import * as Terrier from "@shigomori/engine/Terrier";
import { elapsedMillis } from "@shigomori/engine/elapsed";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import { log } from "@shared/log";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Latch from "effect/Latch";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as Random from "effect/Random";
import * as Schedule from "effect/Schedule";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as ProcessTable from "@shigomori/engine/ProcessTable";
import { scriptEnvOf } from "@shigomori/contracts/scriptEnv";
import * as EngineWorktrees from "@shigomori/engine/Worktrees";
import type * as Engine from "../Engine";
import { findProject, findProjectAndWorktree } from "../projects";
import * as ProcessTrees from "../scripts/ProcessTrees";
import { type PtyHandle, PtySpawnError, spawn } from "../scripts/ScriptRuns";
import { type History, makeHistory } from "./history";
import { makeScreen, type Screen } from "./screen";

const mintHex = (words: number) =>
  Effect.map(
    Effect.all(
      Array.from({ length: words }, () => Random.nextIntBetween(0, 0xffffffff)),
    ),
    (parts) => parts.map((part) => part.toString(16).padStart(8, "0")).join(""),
  );

type Owner = Pick<Terminal, "projectId" | "worktreeId">;

type OpenInput = Owner & {
  readonly size?: GridSize | undefined;
  readonly command?: string;
};

type Start = {
  readonly cwd: string;
  readonly env: Readonly<Record<string, string | undefined>>;
};

const DEFAULT_SIZE: GridSize = { cols: 120, rows: 40 };

function pieces(data: string): string[] {
  const out: string[] = [];
  let at = 0;
  while (at < data.length) {
    let end = Math.min(data.length, at + CHUNK_MAX);
    const last = data.charCodeAt(end - 1);
    if (end < data.length && last >= 0xd800 && last <= 0xdbff) end -= 1;
    out.push(data.slice(at, end));
    at = end;
  }
  return out;
}
// Coalesce small reads into frames, flushing immediately on synchronized output
// end (DEC 2026).
const QUIET = Duration.millis(2);
const BATCH = Duration.millis(16);
const FRAME_END = "\x1b[?2026l";
const CLIENT_BACKLOG = 64;
const CLIENT_STALL = Duration.seconds(2);
const RESTORE_WAIT = Duration.seconds(5);
// UTF-16 code units: at most 768 KiB as UTF-8 so one chunk fits a framed
// message.
const CHUNK_MAX = 256 * 1024;
const PAUSE_AT = 1024 * 1024;
const RESUME_AT = 256 * 1024;
const SCREEN_BEHIND = 1024 * 1024;
const SAVE_QUIET = Duration.seconds(2);
const SAVE_AT_MOST = Duration.minutes(1);
const STOPPING = { graceMs: 1_000, wait: true, how: "hangup" } as const;
const BUSY_EVERY = Duration.seconds(2);
// Tracks DEC private modes, kitty keyboard ops, and RIS (\x1bc), skipping
// embedded controls except CAN/SUB.
const SCREEN_MODES = new RegExp(
  String.raw`(?:\x1b\[|\x9b)\?([\d;\x00-\x17\x19\x1c-\x1f]+)([hl])|(?:\x1b\[|\x9b)([=><])([\d;]*)u|\x1bc`,
  "g",
);
// Trailing incomplete CSI or control string carried over to the next chunk.
const UNFINISHED = new RegExp(
  String.raw`(?:\x1b\[|\x9b)[\x00-\x17\x19\x1c-\x3f]*$|(?:\x1b[\]P_^X]|[\x90\x98\x9d-\x9f])[^\x07\x1b\x9c]*\x1b?$|\x1b$`,
);
const ALTERNATE = new Set([1049, 1047, 47]);
// Mode 1006 is not preserved by screen snapshots.
const SGR_MOUSE = 1006;

const RESTORED_TAIL = "\x1b[0m\r\n";

type Kitty = {
  readonly flags: number;
  readonly stack: readonly number[];
  readonly other: number;
  readonly otherStack: readonly number[];
};
const KITTY_OFF: Kitty = { flags: 0, stack: [], other: 0, otherStack: [] };
// Matches xterm's stack cap.
const KITTY_STACK_MAX = 16;

const otherScreen = (kitty: Kitty): Kitty => ({
  flags: kitty.other,
  stack: kitty.otherStack,
  other: kitty.flags,
  otherStack: kitty.stack,
});

const kittyAfter = (kitty: Kitty, op: string, numbers: string): Kitty => {
  const [first = 0, mode = 1] = numbers.split(";").map(Number);
  if (op === "=") {
    const flags =
      mode === 2
        ? kitty.flags | first
        : mode === 3
          ? kitty.flags & ~first
          : first;
    return { ...kitty, flags };
  }
  if (op === ">") {
    const stack = [...kitty.stack, kitty.flags].slice(-KITTY_STACK_MAX);
    return { ...kitty, flags: first, stack };
  }
  const left = kitty.stack.length - Math.max(1, first);
  return left <= 0
    ? { ...kitty, flags: 0, stack: [] }
    : {
        ...kitty,
        flags: kitty.stack[left] ?? 0,
        stack: kitty.stack.slice(0, left),
      };
};

type Followed = {
  readonly alternate: boolean;
  readonly kitty: Kitty;
  readonly sgrMouse: boolean;
  readonly carry: string;
};

const followScreen = (before: Followed, data: string): Followed => {
  const seen = before.carry + data;
  let { alternate, kitty, sgrMouse } = before;
  for (const match of seen.matchAll(SCREEN_MODES)) {
    const [sequence, sequenceModes, set, op, numbers] = match;
    if (op !== undefined) {
      kitty = kittyAfter(kitty, op, numbers ?? "");
      continue;
    }
    if (sequence === "\x1bc") {
      alternate = false;
      kitty = KITTY_OFF;
      sgrMouse = false;
      continue;
    }
    const listed = (sequenceModes?.replace(/[^\d;]/g, "").split(";") ?? []).map(
      Number,
    );
    if (listed.includes(SGR_MOUSE)) sgrMouse = set === "h";
    if (!listed.some((mode) => ALTERNATE.has(mode))) continue;
    if (set === "h" ? !alternate : alternate) kitty = otherScreen(kitty);
    alternate = set === "h";
  }
  return {
    alternate,
    kitty,
    sgrMouse,
    carry: (UNFINISHED.exec(seen)?.[0] ?? "").slice(-256),
  };
};

type Shown = Followed & { readonly seq: number };

interface Session {
  terminal: Terminal;
  cwd: string;
  readonly pty: PtyHandle;
  readonly history: History;
  readonly screen: Screen<Shown>;
  readonly events: PubSub.PubSub<TerminalEvent>;
  readonly scope: Scope.Closeable;
  readonly incarnation: string;
  readonly changed: Latch.Latch;
  changedAt: number;
  seq: number;
  size: GridSize;
  exited: Option.Option<number | null>;
  followed: Followed;
  // When zero, the headless screen answers terminal queries itself.
  viewers: number;
  forget: boolean;
}

export class Terminals extends Context.Service<
  Terminals,
  {
    readonly list: Stream.Stream<ReadonlyArray<Terminal>>;
    readonly open: (
      input: OpenInput,
    ) => Effect.Effect<
      Terminal,
      PtySpawnError | UnknownProjectError | UnknownWorktreeError
    >;
    readonly close: (
      terminalId: string,
    ) => Effect.Effect<void, UnknownTerminalError>;
    readonly move: (
      terminalId: string,
      worktreeId: string,
    ) => Effect.Effect<
      void,
      UnknownTerminalError | UnknownProjectError | UnknownWorktreeError
    >;
    readonly attach: (
      terminalId: string,
      after?: { readonly incarnation: string; readonly seq: number },
    ) => Stream.Stream<TerminalEvent, UnknownTerminalError>;
    readonly write: (
      terminalId: string,
      data: string,
    ) => Effect.Effect<void, UnknownTerminalError>;
    readonly resize: (
      terminalId: string,
      size: GridSize,
    ) => Effect.Effect<void, UnknownTerminalError>;
    readonly openIn: (worktreeId: string) => number;
    readonly closeMissing: (
      gone: (projectId: string) => boolean,
    ) => Effect.Effect<void>;
    readonly closeOf: (owner: {
      readonly projectId: string;
      readonly worktreeId?: string;
      readonly spare?: string;
    }) => Effect.Effect<void>;
    readonly closeEvery: Effect.Effect<void>;
    readonly busy: Effect.Effect<number>;
  }
>()("sm/host/Terminals") {}

const make = (baseEnv: NodeJS.ProcessEnv) =>
  Effect.gen(function* () {
    const engine = yield* Effect.context<Engine.Services>();
    const startOf = (owner: Owner) =>
      Effect.gen(function* () {
        const located = yield* findProjectAndWorktree(
          owner.projectId,
          owner.worktreeId,
        );
        const context = yield* (yield* EngineWorktrees.Worktrees).scriptContext(
          located,
        );
        return {
          cwd: located.worktree.path,
          env: {
            ...baseEnv,
            TERM: "xterm-256color",
            COLORTERM: "truecolor",
            ...scriptEnvOf(context),
          },
        } satisfies Start;
      }).pipe(Effect.provide(engine));
    // Return null on empty listing or uncertain errors so transient failures
    // don't close live terminals.
    const presentIn = (
      projectId: string,
      gone: (projectId: string) => boolean,
    ) =>
      Effect.gen(function* () {
        const project = yield* findProject(projectId);
        const { rows } = yield* (yield* EngineWorktrees.Worktrees).identityList(
          [project],
          { primaryRef: false },
        );
        return rows.length === 0
          ? null
          : new Map(rows.map((w) => [w.id, w.path]));
      }).pipe(
        Effect.catchTag("UnknownProjectError", () =>
          Effect.succeed(gone(projectId) ? new Map<string, string>() : null),
        ),
        Effect.catchCause(() => Effect.succeed(null)),
        Effect.provide(engine),
      );
    const layerScope = yield* Effect.scope;
    // A quit closes every terminal at once.
    const sessionScopes = yield* Scope.fork(layerScope, "parallel");
    const processTable = yield* ProcessTable.ProcessTable;
    const trees = yield* ProcessTrees.ProcessTrees;
    const fs = yield* FileSystem.FileSystem;
    const { interactive } = yield* Shells.Shells;
    const saved = yield* SavedTerminals.SavedTerminals;
    const terrier = yield* Terrier.Terrier;
    const sessions = new Map<string, Session>();
    const listed = yield* SubscriptionRef.make<ReadonlyArray<Terminal>>([]);
    const announce = Effect.suspend(() =>
      SubscriptionRef.set(
        listed,
        [...sessions.values()].map((session) => session.terminal),
      ),
    );

    // Gate list/lookups until restore finishes (or times out) so reconnecting
    // clients don't see restored terminals as closed.
    const back = yield* Latch.make(false);

    const listedSession = (terminalId: string, live = false) =>
      Latch.whenOpen(
        back,
        Effect.suspend(() => {
          const session = sessions.get(terminalId);
          return session === undefined ||
            (live && Option.isSome(session.exited))
            ? Effect.fail(new UnknownTerminalError({ terminalId }))
            : Effect.succeed(session);
        }),
      );
    const find = (terminalId: string) => listedSession(terminalId, true);
    const living = () =>
      [...sessions.values()].filter((session) => Option.isNone(session.exited));

    const held = (among: readonly Session[]) =>
      processTable.held(among.map((session) => session.pty.pid));

    const exists = (path: string) =>
      fs.exists(path).pipe(Effect.orElseSucceed(() => false));

    const missingFrom = Effect.fnUntraced(function* (
      folders: ReadonlyMap<string, string> | null,
      worktreeId: string,
    ) {
      if (folders === null) return false;
      const path = folders.get(worktreeId);
      return path === undefined || !(yield* exists(path));
    });

    const pump = (
      session: Session,
      reads: Queue.Queue<string | number>,
      backlog: { bytes: number; paused: boolean },
    ) =>
      Effect.gen(function* () {
        const batch = Duration.toMillis(BATCH);
        let sentAt = Number.NEGATIVE_INFINITY;
        while (true) {
          const taken: Array<string | number> = [
            ...(yield* Queue.takeAll(reads)),
          ];
          const start = yield* elapsedMillis;
          let latest: ReadonlyArray<string | number> = taken;
          while (
            latest.every(
              (item) => typeof item === "string" && !item.includes(FRAME_END),
            ) &&
            (yield* elapsedMillis) - start < batch
          ) {
            const next = yield* Queue.takeAll(reads).pipe(
              Effect.timeoutOption(QUIET),
            );
            if (Option.isSome(next)) {
              latest = next.value;
              taken.push(...latest);
            } else if ((yield* elapsedMillis) - sentAt >= batch) {
              break;
            }
          }
          sentAt = yield* elapsedMillis;
          let data = "";
          let ended: Option.Option<number> = Option.none();
          for (const item of taken) {
            if (typeof item === "string") data += item;
            else ended = Option.some(item);
          }
          backlog.bytes -= data.length;
          if (backlog.paused && backlog.bytes < RESUME_AT) {
            backlog.paused = false;
            session.pty.resume();
          }
          session.followed = followScreen(session.followed, data);
          const chunks = pieces(data);
          // Queue into screen before publishing so an attaching client's
          // snapshot includes these chunks.
          session.screen.write(
            data,
            { ...session.followed, seq: session.seq + chunks.length },
            session.viewers === 0,
          );
          for (const piece of chunks) {
            session.seq += 1;
            session.history.append(session.seq, piece);
            session.changedAt = yield* elapsedMillis;
            session.changed.openUnsafe();
            yield* PubSub.publish(session.events, {
              kind: "output",
              data: piece,
              seq: session.seq,
            });
          }
          if (session.screen.behind() > SCREEN_BEHIND) {
            yield* session.screen.parsed;
          }
          if (Option.isSome(ended)) {
            session.exited = Option.some(ended.value);
            session.forget = true;
            yield* PubSub.publish(session.events, {
              kind: "exit",
              code: ended.value,
            });
            // Fork in layerScope because this fiber lives inside session.scope.
            yield* Effect.forkIn(end(session), layerScope);
            return;
          }
        }
      });

    const end = (session: Session) =>
      Effect.gen(function* () {
        if (sessions.get(session.terminal.terminalId) !== session) return;
        sessions.delete(session.terminal.terminalId);
        yield* announce;
        if (Option.isNone(session.exited)) {
          session.exited = Option.some(null);
          yield* PubSub.publish(session.events, {
            kind: "exit",
            code: null,
          }).pipe(Effect.timeout(Duration.seconds(1)), Effect.ignore);
        }
        yield* Scope.close(session.scope, Exit.void);
      });

    const persist = Effect.fnUntraced(function* (session: Session) {
      const folder = yield* processTable.cwdOf(session.pty.pid);
      yield* saved.save({
        ...session.terminal,
        cwd: Option.getOrElse(folder, () => session.cwd),
        seq: session.seq,
        history: yield* session.screen.saved,
      });
    });

    const keepSaved = (session: Session) =>
      Effect.forever(
        Effect.gen(function* () {
          yield* session.changed.await;
          const deadline = session.changedAt + Duration.toMillis(SAVE_AT_MOST);
          while (true) {
            const due = Math.min(
              session.changedAt + Duration.toMillis(SAVE_QUIET),
              deadline,
            );
            const now = yield* elapsedMillis;
            if (now >= due) break;
            yield* Effect.sleep(due - now);
          }
          session.changed.closeUnsafe();
          if (session.forget) return;
          yield* persist(session).pipe(
            Effect.catchDefect((defect) =>
              Effect.logWarning("[terminals] a terminal was not saved", defect),
            ),
          );
        }),
      );

    const begin = Effect.fnUntraced(function* (
      opened: Omit<Terminal, "syntax">,
      { cwd, env }: Start,
      size: GridSize,
      restored?: { readonly seq: number; readonly history: string },
    ) {
      const scope = yield* Scope.fork(sessionScopes);
      return yield* Effect.gen(function* () {
        const shell = yield* interactive;
        const terminal: Terminal = { ...opened, syntax: shell.syntax };
        const pty = yield* spawn(
          {
            shell,
            command: null,
            cwd,
            env: { ...env, [TERMINAL_ID_ENV]: terminal.terminalId },
            ...size,
          },
          () => STOPPING,
        ).pipe(
          Scope.provide(scope),
          Effect.provideService(ProcessTrees.ProcessTrees, trees),
          Effect.provideService(FileSystem.FileSystem, fs),
        );
        // Bump seq in a new incarnation so pre-restart clients perform a full
        // reset.
        const first = restored === undefined ? 0 : restored.seq + 1;
        const followed: Followed = {
          alternate: false,
          kitty: KITTY_OFF,
          sgrMouse: false,
          carry: "",
        };
        const session: Session = {
          terminal,
          cwd,
          pty,
          incarnation: yield* mintHex(4),
          history: makeHistory(first),
          screen: makeScreen(
            size,
            restored === undefined ? "" : restored.history + RESTORED_TAIL,
            { ...followed, seq: first },
            (answer) => {
              if (Option.isNone(session.exited)) pty.write(answer);
            },
          ),
          events: yield* PubSub.bounded<TerminalEvent>(CLIENT_BACKLOG),
          scope,
          changed: Latch.makeUnsafe(false),
          changedAt: 0,
          seq: first,
          size,
          exited: Option.none(),
          followed,
          viewers: 0,
          forget: false,
        };
        yield* Scope.addFinalizer(scope, PubSub.shutdown(session.events));
        const reads = yield* Queue.unbounded<string | number>();
        const backlog = { bytes: 0, paused: false };
        pty.onData((data) => {
          backlog.bytes += data.length;
          Queue.offerUnsafe(reads, data);
          if (!backlog.paused && backlog.bytes > PAUSE_AT) {
            backlog.paused = true;
            pty.pause();
          }
        });
        // Catch read errors so node-pty does not crash the host before the exit
        // event arrives.
        pty.onError((error) => {
          log.warn(`[terminals] a terminal's PTY failed: ${error.message}`);
        });
        pty.onExit(({ exitCode, signal }) => {
          Queue.offerUnsafe(reads, signal ? 128 + signal : exitCode);
        });
        yield* Effect.forkIn(pump(session, reads, backlog), scope);
        // Registered before keepSaved so this finalizer runs after the saver
        // stops and while the shell is still alive.
        yield* Scope.addFinalizer(
          scope,
          Effect.gen(function* () {
            if (!session.forget) return yield* persist(session);
            yield* saved.forget(terminal.terminalId);
          }),
        );
        yield* Effect.forkIn(keepSaved(session), scope);
        // Wait for real pid before listing so busy checks can inspect it.
        yield* pty.started;
        sessions.set(terminal.terminalId, session);
        yield* announce;
        return session;
      }).pipe(Effect.onError(() => Scope.close(scope, Exit.void)));
    });

    const mintId = mintHex(2);

    const open = Effect.fn("Terminals.open")(function* (input: OpenInput) {
      const start = yield* startOf(input);
      const terminal = {
        terminalId: yield* mintId,
        projectId: input.projectId,
        worktreeId: input.worktreeId,
        openedAt: yield* Clock.currentTimeMillis,
        busy: false,
      };
      yield* Effect.annotateCurrentSpan({ terminalId: terminal.terminalId });
      const session = yield* begin(terminal, start, input.size ?? DEFAULT_SIZE);
      if (input.command !== undefined) session.pty.write(`${input.command}\r`);
      return session.terminal;
    });

    const closeAll = (matches: (session: Session) => boolean) =>
      Effect.forEach(
        [...sessions.values()].filter(matches),
        (session) => {
          session.forget = true;
          return end(session);
        },
        { concurrency: "unbounded", discard: true },
      );

    const restore = Effect.gen(function* () {
      yield* Effect.forEach(
        yield* saved.list,
        ({ cwd, seq, history, ...terminal }) =>
          Effect.gen(function* () {
            const start = yield* Effect.option(startOf(terminal));
            if (Option.isNone(start)) {
              const { trouble } = yield* terrier.listing;
              const folders = yield* presentIn(terminal.projectId, () =>
                Option.isNone(trouble),
              );
              if (yield* missingFrom(folders, terminal.worktreeId)) {
                yield* saved.forget(terminal.terminalId);
              }
              return;
            }
            const folder = (yield* exists(cwd)) ? cwd : start.value.cwd;
            yield* begin(
              { ...terminal, busy: false },
              { ...start.value, cwd: folder },
              DEFAULT_SIZE,
              { seq, history },
            ).pipe(
              Effect.onError(() => saved.forget(terminal.terminalId)),
              Effect.catchTag("PtySpawnError", (error) =>
                Effect.logWarning(
                  "[terminals] a saved terminal did not start",
                  error,
                ),
              ),
            );
          }),
        { concurrency: 4, discard: true },
      );
    });
    yield* restore.pipe(
      Effect.withSpan("Terminals.restore"),
      Effect.ensuring(Latch.open(back)),
      Effect.forkIn(layerScope),
    );
    yield* Latch.open(back).pipe(
      Effect.delay(RESTORE_WAIT),
      Effect.forkIn(layerScope),
    );

    yield* Effect.gen(function* () {
      const shells = living();
      const pids = yield* held(shells);
      let changed = false;
      for (const session of shells) {
        const busy = pids.has(session.pty.pid);
        if (busy === session.terminal.busy) continue;
        session.terminal = { ...session.terminal, busy };
        changed = true;
      }
      if (changed) yield* announce;
    }).pipe(
      Effect.ignoreCause,
      Effect.repeat(Schedule.spaced(BUSY_EVERY)),
      Effect.forkIn(layerScope),
    );

    const attached = (
      session: Session,
      after: { readonly incarnation: string; readonly seq: number } | undefined,
    ): Stream.Stream<TerminalEvent> => {
      let from = after;
      let stalled = false;
      const round = Stream.unwrap(
        Effect.gen(function* () {
          stalled = false;
          const opening = (
            size: GridSize,
            past: { data: string; seq: number; reset: boolean },
          ) => ({
            past,
            head: [
              { kind: "size", ...size },
              { kind: "history", incarnation: session.incarnation, ...past },
            ] satisfies TerminalEvent[],
          });
          const headOf = Effect.gen(function* () {
            const since =
              from?.incarnation === session.incarnation
                ? session.history.since(from.seq)
                : undefined;
            if (since !== undefined) {
              return opening(session.size, { ...since, reset: false });
            }
            const { data, size, at } = yield* session.screen.snapshot;
            const mouse = at.sgrMouse ? `\x1b[?${SGR_MOUSE}h` : "";
            return opening(size, {
              data: `${data}\x1b[=${at.kitty.flags}u${mouse}${at.carry}`,
              seq: at.seq,
              reset: true,
            });
          });
          if (Option.isSome(session.exited)) {
            return Stream.fromIterable([
              ...(yield* headOf).head,
              { kind: "exit", code: session.exited.value },
            ] satisfies TerminalEvent[]);
          }
          const subscribed = yield* Scope.fork(yield* Effect.scope);
          const live = yield* PubSub.subscribe(session.events).pipe(
            Scope.provide(subscribed),
          );
          yield* Effect.acquireRelease(
            Effect.sync(() => {
              session.viewers += 1;
            }),
            () =>
              Effect.sync(() => {
                session.viewers -= 1;
              }),
          ).pipe(Scope.provide(subscribed));
          // Read snapshot after subscribing and dedupe by seq so no chunk is
          // missed.
          const { past, head } = yield* headOf;
          from = { incarnation: session.incarnation, seq: past.seq };
          const taken = yield* Queue.bounded<TerminalEvent, Cause.Done>(
            CLIENT_BACKLOG,
          );
          yield* Stream.fromSubscription(live).pipe(
            Stream.runForEach((event) =>
              Queue.offer(taken, event).pipe(Effect.timeout(CLIENT_STALL)),
            ),
            Effect.catch(() =>
              Effect.sync(() => {
                stalled = true;
              }),
            ),
            Effect.ensuring(
              Scope.close(subscribed, Exit.void).pipe(
                Effect.andThen(Queue.end(taken)),
              ),
            ),
            Effect.forkScoped,
          );
          return Stream.fromIterable(head).pipe(
            Stream.concat(
              Stream.fromQueue(taken).pipe(
                Stream.filter(
                  (event) => event.kind !== "output" || event.seq > past.seq,
                ),
                Stream.tap((event) =>
                  Effect.sync(() => {
                    if (event.kind === "output") {
                      from = {
                        incarnation: session.incarnation,
                        seq: event.seq,
                      };
                    }
                  }),
                ),
                Stream.takeUntil((event) => event.kind === "exit"),
              ),
            ),
          );
        }),
      );
      return round.pipe(
        Stream.repeat(Schedule.forever.pipe(Schedule.while(() => stalled))),
      );
    };

    return Terminals.of({
      list: Stream.unwrap(
        Latch.whenOpen(back, Effect.succeed(SubscriptionRef.changes(listed))),
      ),
      open,
      close: Effect.fn("Terminals.close")(function* (terminalId: string) {
        const session = yield* listedSession(terminalId);
        session.forget = true;
        yield* end(session);
      }),
      move: Effect.fn("Terminals.move")(function* (
        terminalId: string,
        worktreeId: string,
      ) {
        const session = yield* find(terminalId);
        const { cwd } = yield* startOf({
          projectId: session.terminal.projectId,
          worktreeId,
        });
        const isHeld = yield* held([session]).pipe(
          Effect.map((pids) => pids.has(session.pty.pid)),
          Effect.orElseSucceed(() => true),
        );
        if (!isHeld) {
          yield* Effect.sync(() =>
            session.pty.write(typedLines[session.terminal.syntax].goTo(cwd)),
          ).pipe(Effect.ignore);
          session.cwd = cwd;
        }
        session.terminal = { ...session.terminal, worktreeId };
        yield* announce;
        session.changedAt = yield* elapsedMillis;
        session.changed.openUnsafe();
      }),
      attach: (terminalId, after) =>
        Stream.unwrap(
          Effect.map(listedSession(terminalId), (session) =>
            attached(session, after),
          ),
        ),
      write: Effect.fn("Terminals.write")(function* (
        terminalId: string,
        data: string,
      ) {
        const session = yield* find(terminalId);
        yield* Effect.sync(() => session.pty.write(data)).pipe(Effect.ignore);
      }),
      resize: Effect.fn("Terminals.resize")(function* (
        terminalId: string,
        size: GridSize,
      ) {
        const session = yield* find(terminalId);
        if (
          size.cols === session.size.cols &&
          size.rows === session.size.rows
        ) {
          return;
        }
        session.size = size;
        session.screen.resize(size);
        yield* Effect.sync(() => session.pty.resize(size.cols, size.rows)).pipe(
          Effect.ignore,
        );
        yield* PubSub.publish(session.events, { kind: "size", ...size });
      }),
      busy: Effect.suspend(() => held(living())).pipe(
        Effect.map((pids) => pids.size),
        Effect.orElseSucceed(() => 0),
        Effect.withSpan("Terminals.busy"),
      ),
      openIn: (worktreeId) =>
        living().filter(({ terminal }) => terminal.worktreeId === worktreeId)
          .length,
      closeMissing: Effect.fn("Terminals.closeMissing")(function* (
        gone: (projectId: string) => boolean,
      ) {
        const owned = [...sessions.values()];
        const projects = new Set(
          owned.map((session) => session.terminal.projectId),
        );
        const present = new Map(
          yield* Effect.forEach(
            projects,
            (projectId) =>
              Effect.map(
                presentIn(projectId, gone),
                (folders) => [projectId, folders] as const,
              ),
            { concurrency: "unbounded" },
          ),
        );
        const missing = new Set<string>();
        for (const { terminal } of owned) {
          const folders = present.get(terminal.projectId) ?? null;
          if (yield* missingFrom(folders, terminal.worktreeId)) {
            missing.add(terminal.terminalId);
          }
        }
        yield* closeAll((session) => missing.has(session.terminal.terminalId));
      }),
      closeOf: Effect.fn("Terminals.closeOf")(function* ({
        projectId,
        worktreeId,
        spare,
      }) {
        yield* closeAll(
          ({ terminal }) =>
            terminal.projectId === projectId &&
            (worktreeId === undefined || terminal.worktreeId === worktreeId) &&
            terminal.terminalId !== spare,
        );
      }),
      closeEvery: closeAll(() => true),
    });
  });

export const layer = (baseEnv: NodeJS.ProcessEnv) =>
  Layer.effect(Terminals, make(baseEnv));
