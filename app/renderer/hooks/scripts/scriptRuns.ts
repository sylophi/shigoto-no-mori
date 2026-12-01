import {
  type RemovedWorktreeScripts,
  type RunningScript,
  type ScriptEvent,
  scriptErrorLine,
} from "@shigomori/contracts/schemas";
import { errorMessageOf } from "@shigomori/contracts/errors";
import { scriptsContract } from "@shigomori/contracts/modules/scripts";
import type {
  ScriptActivityKind,
  ScriptRunState,
} from "@shigomori/ui/lib/scriptRun.ts";
import { assertNever } from "@shigomori/ui/lib/utils.ts";
import * as Effect from "effect/Effect";
import * as FiberSet from "effect/FiberSet";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Stream from "effect/Stream";
import type { HostApi } from "@/lib/runtime/Api";
import { inputPieces } from "@/lib/terminalInput";
import {
  accountsLeftAtom,
  clientAtoms,
  deviceApi,
  heard,
  hostSessionAtom,
  localDeviceIdAtom,
  valueNow,
} from "@/lib/runtime/atoms";
import { toast } from "@/lib/toast";
import { KeyedSubscribers } from "@/store/keyedSubscribers";
import { scriptKey, type ScriptKey, type ScriptSlot } from "@/store/scriptSlot";

const MAX_OUTPUT_BYTES = 1024 * 1024;

// Caps pre-bind buffers for orphaned runs (e.g. streaming across a reload) that
// will never bind.
const MAX_PENDING_CHUNKS = 500;

// Grace period before dropping a run absent from the list, since exit can trail
// the list stream.
const LOST_GRACE_MS = 5_000;

type PostStartEvent = Exclude<ScriptEvent, { kind: "started" }>;

// pending: events received before scripts.run resolves. ignored: detached while
// live, dropped until exit.
type Attaching = {
  readonly kind: "attaching";
  events: PostStartEvent[];
  lost: boolean;
};
type Binding =
  | { readonly kind: "pending"; readonly events: PostStartEvent[] }
  | Attaching
  | { readonly kind: "bound"; readonly key: ScriptKey }
  | { readonly kind: "ignored" };

type SlotKind =
  | "setup"
  | "teardown"
  | "package"
  | "portPoolProvision"
  | "portPoolRelease";

function deriveSlotKind(slot: ScriptSlot): SlotKind {
  if (slot.kind === "portPool") {
    return slot.phase === "provision" ? "portPoolProvision" : "portPoolRelease";
  }
  return slot.kind;
}

interface OutputLog {
  chunks: string[];
  bytes: number;
}

type OutputUpdate = { readonly data: string; readonly reset: boolean };

interface RunMeta {
  worktreeId: string;
  slotKind: SlotKind;
  // Monotonic end counter so unseen failures compare by order rather than
  // clock.
  endOrder?: number;
}

export const EMPTY_STATE: ScriptRunState = Object.freeze({
  runId: null,
  status: "idle" as const,
  hasOutput: false,
  interactive: false,
  exitCode: null,
  startedAt: null,
  endedAt: null,
  cancelling: false,
});

interface StartInput {
  key: ScriptKey;
  worktreeId: string;
  slot: ScriptSlot;
  runner: () => Promise<{ runId: string }>;
}

type RunsState = {
  readonly states: ReadonlyMap<ScriptKey, ScriptRunState>;
  readonly meta: ReadonlyMap<ScriptKey, RunMeta>;
  readonly seenThrough: ReadonlyMap<string, number>;
};

const NO_RUNS: RunsState = {
  states: new Map(),
  meta: new Map(),
  seenThrough: new Map(),
};

const withEntry = <K, V>(map: ReadonlyMap<K, V>, key: K, value: V) =>
  new Map(map).set(key, value);

const withoutEntry = <K, V>(map: ReadonlyMap<K, V>, key: K) => {
  const next = new Map(map);
  next.delete(key);
  return next;
};

export class ScriptRuns {
  readonly state = Atom.make(NO_RUNS);
  // Mutated in place outside the atom to avoid re-rendering on every PTY chunk.
  private buffers = new Map<ScriptKey, OutputLog>();
  private outputSubs = new KeyedSubscribers<ScriptKey, OutputUpdate>();
  private bindings = new Map<string, Binding>();
  private listed = new Set<string>();
  private registry: AtomRegistry.AtomRegistry;
  private scripts: HostApi["scripts"];
  private runPromise: <A, E>(effect: Effect.Effect<A, E>) => Promise<A>;
  // True locally (a reload forgets runs the host still reaps), false for peers
  // so only viewers that saw a run warn.
  private warnOnUnseenRemoval: boolean;
  private ends = 0;

  constructor(
    registry: AtomRegistry.AtomRegistry,
    scripts: HostApi["scripts"],
    runPromise: <A, E>(effect: Effect.Effect<A, E>) => Promise<A>,
    warnOnUnseenRemoval: boolean,
  ) {
    this.registry = registry;
    this.scripts = scripts;
    this.runPromise = runPromise;
    this.warnOnUnseenRemoval = warnOnUnseenRemoval;
  }

  private get current(): RunsState {
    return this.registry.get(this.state);
  }

  private publish(next: RunsState): void {
    this.registry.set(this.state, next);
  }

  async run(input: StartInput): Promise<void> {
    this.begin(input.key, input.worktreeId, input.slot, {
      runId: null,
      status: "starting",
      interactive: true,
    });
    // Identity check detects if another run or worktree removal replaced this
    // starting slot.
    const begun = this.current.states.get(input.key);

    let runId: string;
    try {
      const result = await input.runner();
      runId = result.runId;
    } catch (err) {
      if (this.current.states.get(input.key) !== begun) throw err;
      const message = errorMessageOf(err);
      this.appendChunk(input.key, scriptErrorLine(message));
      this.setStateWithActivity(input.key, (s) => ({
        ...s,
        status: "errored",
        endedAt: Date.now(),
      }));
      this.ended(input.key);
      throw err;
    }
    if (this.current.states.get(input.key) !== begun) {
      this.letGo(runId);
      return;
    }

    this.setStateWithActivity(input.key, (s) => ({
      ...s,
      runId,
      status: "running",
    }));

    this.bindRunIdAndDrain(input.key, runId);
  }

  // Returns false only when the attach RPC failed so the caller can retry.
  async attach(run: RunningScript): Promise<boolean> {
    const key = scriptKey(run.projectId, run.worktreeId, run.slot);
    const held = this.current.states.get(key);
    const was = this.bindings.get(run.runId);
    if (held?.runId === run.runId || was?.kind === "attaching") return true;
    if (held?.status === "starting") return true;
    const attaching: Attaching = {
      kind: "attaching",
      events: was?.kind === "pending" ? was.events : [],
      lost: false,
    };
    this.bindings.set(run.runId, attaching);
    try {
      const joined = await this.runPromise(
        this.scripts.attach({ runId: run.runId }),
      ).catch(() => undefined);
      if (joined === undefined) {
        this.bindings.set(
          run.runId,
          was?.kind === "ignored"
            ? was
            : { kind: "pending", events: attaching.events },
        );
        return false;
      }
      if (joined === null) {
        this.bindings.delete(run.runId);
        return true;
      }
      // Already streaming on this connection, so buffered events duplicate the
      // backlog.
      if (joined.streaming) attaching.events = [];
      const now = this.current.states.get(key);
      if (now?.status === "starting" || now?.status === "running") {
        this.letGo(run.runId);
        return true;
      }
      this.begin(key, run.worktreeId, run.slot, {
        runId: run.runId,
        status: "running",
        interactive: run.interactive,
      });
      this.setStateWithActivity(key, (s) => ({
        ...s,
        startedAt: run.startedAt,
      }));
      if (joined.output !== "") this.appendChunk(key, joined.output);
      this.bindRunIdAndDrain(key, run.runId);
      return true;
    } finally {
      if (attaching.lost) this.drop(run.runId);
    }
  }

  // Host streams events per session, so reconnect must re-attach live runs from
  // backlog.
  resume(): void {
    for (const [key, state] of this.current.states) {
      if (state.status === "running" && state.runId !== null) {
        void this.rejoin(key, state.runId);
      }
    }
  }

  private async rejoin(key: ScriptKey, runId: string): Promise<void> {
    const attaching: Attaching = { kind: "attaching", events: [], lost: false };
    this.bindings.set(runId, attaching);
    const joined = await this.runPromise(this.scripts.attach({ runId })).catch(
      () => null,
    );
    if (this.bindings.get(runId) === attaching) {
      if (joined !== null) {
        // Already streaming on this connection, so buffered events duplicate
        // the backlog.
        if (joined.streaming) attaching.events = [];
        const { output } = joined;
        this.buffers.set(key, { chunks: [output], bytes: output.length });
        this.outputSubs.notify(key, { data: output, reset: true });
      }
      this.bindRunIdAndDrain(key, runId);
    }
    if (attaching.lost) this.drop(runId);
  }

  async stopRun(run: RunningScript): Promise<boolean> {
    const key = scriptKey(run.projectId, run.worktreeId, run.slot);
    if (this.current.states.get(key)?.runId === run.runId) {
      return this.cancel(key);
    }
    return (await this.runPromise(this.scripts.cancel({ runId: run.runId })))
      .cancelled;
  }

  async cancel(key: ScriptKey): Promise<boolean> {
    const state = this.current.states.get(key);
    if (!state || !state.runId) return false;
    if (state.status !== "running" && state.status !== "starting") {
      return false;
    }
    this.setStateWithActivity(key, (s) =>
      s.cancelling ? s : { ...s, cancelling: true },
    );
    let cancelled: boolean;
    try {
      ({ cancelled } = await this.runPromise(
        this.scripts.cancel({ runId: state.runId }),
      ));
    } catch {
      this.setStateWithActivity(key, (s) =>
        s.status === "running" || s.status === "starting"
          ? { ...s, cancelling: false }
          : s,
      );
      return false;
    }
    // Host no longer tracks the run, so its exit event was missed.
    if (!cancelled) this.lost(state.runId);
    return cancelled;
  }

  // Only drop runs seen in the prior list, since the list lags a local start.
  settle(runs: readonly RunningScript[]): void {
    const now = new Set(runs.map((run) => run.runId));
    for (const runId of this.listed) {
      if (!now.has(runId)) this.lost(runId);
    }
    this.listed = now;
  }

  private lost(runId: string): void {
    setTimeout(() => this.drop(runId), LOST_GRACE_MS);
  }

  private drop(runId: string): void {
    const binding = this.bindings.get(runId);
    if (binding === undefined) return;
    if (binding.kind === "attaching") {
      binding.lost = true;
      return;
    }
    if (binding.kind !== "bound") {
      this.bindings.delete(runId);
      return;
    }
    this.applyEvent(binding.key, { runId, kind: "exit", code: null });
    // Keep ignored so a late exit event is not buffered as pending forever.
    this.bindings.set(runId, { kind: "ignored" });
  }

  private letGo(runId: string): void {
    const binding = this.bindings.get(runId);
    if (
      binding !== undefined &&
      "events" in binding &&
      binding.events.some((event) => event.kind === "exit")
    ) {
      this.bindings.delete(runId);
      return;
    }
    this.bindings.set(runId, { kind: "ignored" });
  }

  write(key: ScriptKey, data: string): void {
    const runId = this.liveInteractiveRunId(key);
    if (!runId) return;
    for (const piece of inputPieces(data)) {
      void this.runPromise(this.scripts.write({ runId, data: piece })).catch(
        () => {},
      );
    }
  }

  resize(key: ScriptKey, cols: number, rows: number): void {
    const runId = this.liveInteractiveRunId(key);
    if (!runId) return;
    void this.runPromise(this.scripts.resize({ runId, cols, rows })).catch(
      () => {},
    );
  }

  private liveInteractiveRunId(key: ScriptKey): string | null {
    const state = this.current.states.get(key);
    if (!state?.runId || !state.interactive) return null;
    return state.status === "running" ? state.runId : null;
  }

  clear(key: ScriptKey): void {
    const state = this.current.states.get(key);
    if (!state) return;
    if (state.status === "running" || state.status === "starting") return;
    this.forget(key);
  }

  readOutput(key: ScriptKey): readonly string[] {
    return this.buffers.get(key)?.chunks ?? [];
  }

  subscribeOutput(
    key: ScriptKey,
    cb: (update: OutputUpdate) => void,
  ): () => void {
    return this.outputSubs.subscribe(key, cb);
  }

  clearForWorktree(worktreeId: string): boolean {
    const { seenThrough } = this.current;
    if (seenThrough.has(worktreeId)) {
      this.publish({
        ...this.current,
        seenThrough: withoutEntry(seenThrough, worktreeId),
      });
    }
    let touched = false;
    for (const [key, m] of this.current.meta) {
      if (m.worktreeId !== worktreeId) continue;
      this.forget(key);
      touched = true;
    }
    return touched;
  }

  private forget(key: ScriptKey): void {
    const { states, meta } = this.current;
    const state = states.get(key);
    if (state?.status === "running" && state.runId) this.letGo(state.runId);
    this.buffers.delete(key);
    this.publish({
      ...this.current,
      states: withoutEntry(states, key),
      meta: withoutEntry(meta, key),
    });
  }

  handleRemovedWorktree(info: RemovedWorktreeScripts): void {
    const seen = this.clearForWorktree(info.worktreeId);
    if (!seen && !this.warnOnUnseenRemoval) return;
    toast.warning(`${info.worktreeName} was deleted outside the app`, {
      description:
        info.scriptCount === 1
          ? "Its running script was stopped."
          : `Its ${info.scriptCount} running scripts were stopped.`,
    });
  }

  markSeen(worktreeId: string): void {
    this.publish({
      ...this.current,
      seenThrough: withEntry(this.current.seenThrough, worktreeId, this.ends),
    });
  }
  private ended(key: ScriptKey): void {
    const m = this.current.meta.get(key);
    if (!m) return;
    this.ends += 1;
    this.publish({
      ...this.current,
      meta: withEntry(this.current.meta, key, { ...m, endOrder: this.ends }),
    });
  }

  private setStateWithActivity(
    key: ScriptKey,
    update: (prev: ScriptRunState) => ScriptRunState,
  ): void {
    const { states } = this.current;
    const prev = states.get(key) ?? EMPTY_STATE;
    const next = update(prev);
    if (next === prev) return;
    this.publish({ ...this.current, states: withEntry(states, key, next) });
  }

  private appendChunk(key: ScriptKey, chunk: string): void {
    let log = this.buffers.get(key);
    if (!log) {
      log = { chunks: [], bytes: 0 };
      this.buffers.set(key, log);
    }
    log.chunks.push(chunk);
    log.bytes += chunk.length;
    if (log.bytes > MAX_OUTPUT_BYTES) {
      let drop = 0;
      while (log.bytes > MAX_OUTPUT_BYTES && drop < log.chunks.length - 1) {
        log.bytes -= log.chunks[drop]?.length ?? 0;
        drop++;
      }
      log.chunks.splice(0, drop);
    }
    this.outputSubs.notify(key, { data: chunk, reset: false });
    this.setStateWithActivity(key, (s) =>
      s.hasOutput ? s : { ...s, hasOutput: true },
    );
  }

  private applyEvent(key: ScriptKey, event: PostStartEvent): void {
    switch (event.kind) {
      case "data":
        this.appendChunk(key, event.data);
        return;
      case "error":
        this.appendChunk(key, scriptErrorLine(event.data));
        return;
      case "exit": {
        const m = this.current.meta.get(key);
        const stopped = this.current.states.get(key)?.cancelling === true;
        this.bindings.delete(event.runId);
        this.appendChunk(key, exitSentinel(event.code));
        this.setStateWithActivity(key, (s) => ({
          ...s,
          exitCode: event.code,
          status: "exited",
          endedAt: Date.now(),
          cancelling: false,
        }));
        this.ended(key);
        if (event.code !== 0 && m && !stopped) {
          this.toastLifecycleFailure(m.slotKind, event.code);
        }
        return;
      }
      default:
        assertNever(event);
    }
  }

  // Only background post-create hooks toast. Teardown has retry UI and package
  // scripts have a visible console.
  private toastLifecycleFailure(
    slotKind: SlotKind,
    exitCode: number | null,
  ): void {
    const label =
      slotKind === "setup"
        ? "Setup"
        : slotKind === "portPoolProvision"
          ? "Port-pool provision"
          : null;
    if (!label) return;
    toast.warning(`${label} didn't complete cleanly`, {
      description:
        exitCode === null
          ? "See the script console for details."
          : `Exited with code ${exitCode}.`,
    });
  }

  private begin(
    key: ScriptKey,
    worktreeId: string,
    slot: ScriptSlot,
    init: Pick<ScriptRunState, "runId" | "status" | "interactive">,
  ): void {
    const { states, meta } = this.current;
    const prev = states.get(key);
    if (prev?.status === "running" && prev.runId) this.letGo(prev.runId);
    this.publish({
      ...this.current,
      meta: withEntry(meta, key, {
        worktreeId,
        slotKind: deriveSlotKind(slot),
      }),
    });
    this.buffers.delete(key);
    this.setStateWithActivity(key, () => ({
      ...EMPTY_STATE,
      ...init,
      startedAt: Date.now(),
    }));
  }

  private bindRunIdAndDrain(key: ScriptKey, runId: string): void {
    const was = this.bindings.get(runId);
    this.bindings.set(runId, { kind: "bound", key });
    if (was !== undefined && "events" in was) {
      for (const queued of was.events) this.applyEvent(key, queued);
    }
  }

  private bindStarted(event: Extract<ScriptEvent, { kind: "started" }>): void {
    const key = scriptKey(event.projectId, event.worktreeId, event.slot);
    this.begin(key, event.worktreeId, event.slot, {
      runId: event.runId,
      status: "running",
      interactive: false,
    });

    this.bindRunIdAndDrain(key, event.runId);
  }

  handleEvent(event: ScriptEvent): void {
    if (event.kind === "started") {
      this.bindStarted(event);
      return;
    }
    const binding = this.bindings.get(event.runId);
    if (binding === undefined) {
      this.bindings.set(event.runId, { kind: "pending", events: [event] });
      return;
    }
    if (binding.kind === "bound") {
      this.applyEvent(binding.key, event);
      return;
    }
    if (binding.kind === "ignored") {
      if (event.kind === "exit") this.bindings.delete(event.runId);
      return;
    }
    if (binding.events.length >= MAX_PENDING_CHUNKS) binding.events.shift();
    binding.events.push(event);
  }
}

function exitSentinel(code: number | null): string {
  if (code === null) return "\r\n\x1b[2m── stopped ──\x1b[0m\r\n";
  if (code === 0) return "\r\n\x1b[2m── done ──\x1b[0m\r\n";
  return `\r\n\x1b[31m── exit ${code} ──\x1b[0m\r\n`;
}

export function activityOf(
  { states, meta, seenThrough }: RunsState,
  worktreeId: string,
): ScriptActivityKind | null {
  let hasSetup = false;
  let hasPackage = false;
  let hasUnseenFailure = false;
  const seen = seenThrough.get(worktreeId) ?? 0;
  for (const [key, m] of meta) {
    if (m.worktreeId !== worktreeId) continue;
    const s = states.get(key);
    if (!s) continue;
    if (s.status !== "starting" && s.status !== "running") {
      if (s.exitCode && (m.endOrder ?? 0) > seen) hasUnseenFailure = true;
      continue;
    }
    if (m.slotKind === "teardown" || m.slotKind === "portPoolRelease") {
      return "teardown";
    }
    if (m.slotKind === "setup" || m.slotKind === "portPoolProvision") {
      hasSetup = true;
      continue;
    }
    if (m.slotKind === "package") {
      hasPackage = true;
    }
  }
  if (hasSetup) return "setup";
  if (hasPackage) return "package";
  if (hasUnseenFailure) return "failed";
  return null;
}

export const scriptRunsAtom = Atom.family((deviceId: string) =>
  Atom.keepAlive(
    clientAtoms.atom((get) =>
      Effect.gen(function* () {
        const localDeviceId = get(localDeviceIdAtom);
        const local = deviceId === localDeviceId;
        if (!local) get(accountsLeftAtom);
        const api = yield* deviceApi(deviceId, localDeviceId);
        const run = yield* FiberSet.makeRuntimePromise<never>();
        const runs = new ScriptRuns(get.registry, api.scripts, run, local);
        get.mount(runs.state);
        get.subscribe(hostSessionAtom(deviceId), () => runs.resume());
        const pushes = <K extends "event" | "stoppedForRemovedWorktree">(
          key: K,
        ) => api.pushes(scriptsContract, key);
        yield* Stream.runForEach(pushes("event"), (event) =>
          heard("script event", () => runs.handleEvent(event)),
        ).pipe(Effect.forkScoped({ startImmediately: true }));
        yield* Stream.runForEach(pushes("stoppedForRemovedWorktree"), (info) =>
          heard("removed worktree's scripts", () =>
            runs.handleRemovedWorktree(info),
          ),
        ).pipe(Effect.forkScoped({ startImmediately: true }));
        return runs;
      }),
    ),
  ),
);

export function scriptRunsOf(
  registry: AtomRegistry.AtomRegistry,
  deviceId: string,
): ScriptRuns {
  return valueNow(registry, scriptRunsAtom(deviceId));
}
