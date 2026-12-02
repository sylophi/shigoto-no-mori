// A device's runs are its host's: the list says which are up and how the last
// one of each slot ended, and a run's output is followed where it is shown.
// This window keeps only what the host cannot know yet.
import { errorMessageOf } from "@shigomori/contracts/errors";
import { scriptsContract } from "@shigomori/contracts/modules/scripts";
import {
  type RemovedWorktreeScripts,
  type RunningScript,
  type RunningScripts,
  scriptErrorLine,
} from "@shigomori/contracts/schemas";
import type {
  ScriptActivityKind,
  ScriptRunState,
} from "@shigomori/ui/lib/scriptRun.ts";
import type { TerminalScreen } from "@shigomori/ui/views/terminal/TerminalView.tsx";
import * as Effect from "effect/Effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Stream from "effect/Stream";
import type { HostApi } from "@/lib/runtime/Api";
import {
  accountsLeftAtom,
  clientAtoms,
  deviceApi,
  heard,
  hostViewAtom,
  localDeviceIdAtom,
  valueNow,
} from "@/lib/runtime/atoms";
import { whenViewShows } from "@/lib/runtime/viewHooks";
import { followScreen } from "@/lib/screenFeed";
import { inputPieces } from "@/lib/terminalInput";
import { toast } from "@/lib/toast";
import {
  activityKindOf,
  busiest,
  scriptKey,
  type ScriptKey,
  type ScriptSlot,
  slotLabel,
} from "@/store/scriptSlot";

const EMPTY_STATE: ScriptRunState = Object.freeze({
  runId: null,
  status: "idle" as const,
  hasOutput: false,
  interactive: false,
  exitCode: null,
  startedAt: null,
  endedAt: null,
  cancelling: false,
});

// A start the list has yet to show, or one the host refused.
type Local = { readonly worktreeId: string; readonly slot: ScriptSlot } & (
  | { readonly status: "starting"; readonly startedAt: number }
  | {
      readonly status: "errored";
      readonly message: string;
      readonly endedAt: number;
    }
);

type RunsState = {
  readonly local: ReadonlyMap<ScriptKey, Local>;
  // Runs this window asked to stop.
  readonly stopping: ReadonlySet<string>;
  // Ended runs whose failure no longer marks their worktree.
  readonly seen: ReadonlySet<string>;
};

const NO_RUNS: RunsState = {
  local: new Map(),
  stopping: new Set(),
  seen: new Set(),
};

const slotOf = (run: RunningScript) =>
  scriptKey(run.projectId, run.worktreeId, run.slot);

const inSlot = (key: ScriptKey) => (run: RunningScript) => slotOf(run) === key;

export function runStateOf(
  list: RunningScripts | undefined,
  { local, stopping }: RunsState,
  key: ScriptKey,
): ScriptRunState {
  const mine = local.get(key);
  if (mine?.status === "starting") {
    return {
      ...EMPTY_STATE,
      status: "starting",
      interactive: true,
      startedAt: mine.startedAt,
    };
  }
  const running = list?.runs.findLast(inSlot(key));
  if (running !== undefined) {
    return {
      ...EMPTY_STATE,
      runId: running.runId,
      status: "running",
      hasOutput: true,
      interactive: running.interactive,
      startedAt: running.startedAt,
      cancelling: stopping.has(running.runId),
    };
  }
  if (mine?.status === "errored") {
    return {
      ...EMPTY_STATE,
      status: "errored",
      hasOutput: true,
      endedAt: mine.endedAt,
    };
  }
  const ended = list?.ended.find(inSlot(key));
  if (ended === undefined) return EMPTY_STATE;
  return {
    ...EMPTY_STATE,
    runId: ended.runId,
    status: "exited",
    hasOutput: true,
    interactive: ended.interactive,
    exitCode: ended.code,
    startedAt: ended.startedAt,
    endedAt: ended.endedAt,
  };
}

export function activityOf(
  list: RunningScripts | undefined,
  { local, seen }: RunsState,
  worktreeId: string,
): ScriptActivityKind | null {
  const here = <R extends { worktreeId: string }>(run: R) =>
    run.worktreeId === worktreeId;
  const running = [
    ...(list?.runs ?? []).filter(here),
    ...[...local.values()].filter(
      (mine) => here(mine) && mine.status === "starting",
    ),
  ].map((run) => run.slot);
  const unseenFailure = (list?.ended ?? []).some(
    (run) => here(run) && run.code && !seen.has(run.runId),
  );
  return busiest(running) ?? (unseenFailure ? "failed" : null);
}

interface StartInput {
  key: ScriptKey;
  worktreeId: string;
  slot: ScriptSlot;
  runner: () => Promise<{ runId: string }>;
}

export class ScriptRuns {
  readonly state = Atom.make(NO_RUNS);
  private registry: AtomRegistry.AtomRegistry;
  private api: HostApi;
  private listAtom: ReturnType<typeof scriptsListAtom>;
  // True locally (a reload forgets runs the host still reaps), false for peers
  // so only viewers that saw a run warn.
  private warnOnUnseenRemoval: boolean;
  private list: RunningScripts | undefined;
  private watched = new Set<string>();

  constructor(
    registry: AtomRegistry.AtomRegistry,
    api: HostApi,
    listAtom: ReturnType<typeof scriptsListAtom>,
    warnOnUnseenRemoval: boolean,
  ) {
    this.registry = registry;
    this.api = api;
    this.listAtom = listAtom;
    this.warnOnUnseenRemoval = warnOnUnseenRemoval;
  }

  private get current(): RunsState {
    return this.registry.get(this.state);
  }

  private publish(next: Partial<RunsState>): void {
    this.registry.set(this.state, { ...this.current, ...next });
  }

  private setLocal(key: ScriptKey, mine: Local | undefined): void {
    const local = new Map(this.current.local);
    if (mine === undefined) local.delete(key);
    else local.set(key, mine);
    this.publish({ local });
  }

  private setStopping(runId: string, stopping: boolean): void {
    const next = new Set(this.current.stopping);
    if (stopping) next.add(runId);
    else next.delete(runId);
    this.publish({ stopping: next });
  }

  async run({ key, worktreeId, slot, runner }: StartInput): Promise<void> {
    const starting: Local = {
      worktreeId,
      slot,
      status: "starting",
      startedAt: Date.now(),
    };
    this.setLocal(key, starting);
    // Another start or the worktree's removal may replace this one meanwhile.
    const mine = () => this.current.local.get(key) === starting;
    let runId: string;
    try {
      ({ runId } = await runner());
    } catch (error) {
      if (mine()) {
        this.setLocal(key, {
          worktreeId,
          slot,
          status: "errored",
          message: errorMessageOf(error),
          endedAt: Date.now(),
        });
      }
      throw error;
    }
    // Starting until the list shows the run, which then says how it goes.
    await whenViewShows(this.registry, this.listAtom, (list) =>
      [...list.runs, ...list.ended].some((run) => run.runId === runId),
    );
    if (mine()) this.setLocal(key, undefined);
  }

  // False when the host no longer runs it, or could not be asked.
  async cancel(runId: string): Promise<boolean> {
    this.setStopping(runId, true);
    const cancelled = await this.api
      .run(this.api.scripts.cancel({ runId }))
      .then((answer) => answer.cancelled)
      .catch(() => false);
    if (!cancelled) this.setStopping(runId, false);
    return cancelled;
  }

  write(runId: string, data: string): void {
    for (const piece of inputPieces(data)) {
      void this.api
        .run(this.api.scripts.write({ runId, data: piece }))
        .catch(() => {});
    }
  }

  resize(runId: string, cols: number, rows: number): void {
    void this.api
      .run(this.api.scripts.resize({ runId, cols, rows }))
      .catch(() => {});
  }

  // The slot's console: its run's output, or what a start the host refused
  // left there.
  follow(
    key: ScriptKey,
    runId: string | null,
    screen: TerminalScreen,
  ): () => void {
    if (runId === null) {
      const mine = this.current.local.get(key);
      if (mine?.status === "errored") {
        screen.replay(scriptErrorLine(mine.message), true);
      }
      return () => {};
    }
    return followScreen(
      this.api,
      (after) =>
        this.api.view(scriptsContract, "follow", { runId, after: after?.seq }),
      screen,
      () => {},
    );
  }

  clear(key: ScriptKey): void {
    if (this.current.local.get(key)?.status === "errored") {
      this.setLocal(key, undefined);
      return;
    }
    const ended = this.list?.ended.find(inSlot(key));
    if (ended === undefined) return;
    void this.api
      .run(this.api.scripts.clear({ runId: ended.runId }))
      .catch(() => {});
  }

  clearForWorktree(worktreeId: string): void {
    this.watched.delete(worktreeId);
    const local = new Map(this.current.local);
    for (const [key, mine] of local) {
      if (mine.worktreeId === worktreeId) local.delete(key);
    }
    if (local.size !== this.current.local.size) this.publish({ local });
  }

  handleRemovedWorktree(info: RemovedWorktreeScripts): void {
    const watched = this.watched.has(info.worktreeId);
    this.clearForWorktree(info.worktreeId);
    if (!watched && !this.warnOnUnseenRemoval) return;
    toast.warning(`${info.worktreeName} was deleted outside the app`, {
      description:
        info.scriptCount === 1
          ? "Its running script was stopped."
          : `Its ${info.scriptCount} running scripts were stopped.`,
    });
  }

  markSeen(worktreeId: string): void {
    const ended = (this.list?.ended ?? []).filter(
      (run) => run.worktreeId === worktreeId,
    );
    if (ended.every((run) => this.current.seen.has(run.runId))) return;
    this.publish({
      seen: new Set([...this.current.seen, ...ended.map((run) => run.runId)]),
    });
  }

  // Each list the host sends. What ended before the first one is old news,
  // and what ends after it is told once.
  saw(list: RunningScripts): void {
    if (list === this.list) return;
    const first = this.list === undefined;
    const endedBefore = new Set(this.list?.ended.map((run) => run.runId));
    this.list = list;
    const { local, stopping, seen } = this.current;
    const up = new Set(list.runs.map((run) => run.runId));
    const ended = new Set(list.ended.map((run) => run.runId));
    for (const run of [...list.runs, ...list.ended]) {
      this.watched.add(run.worktreeId);
    }
    const nowSeen = new Set([...seen].filter((runId) => ended.has(runId)));
    // A slot that ran since, from any window, has newer news than a start
    // this window was refused.
    const ranSince = new Set(list.runs.map(slotOf));
    for (const run of list.ended) {
      if (endedBefore.has(run.runId)) continue;
      if (first) nowSeen.add(run.runId);
      else {
        ranSince.add(slotOf(run));
        if (run.code !== 0 && !stopping.has(run.runId)) {
          toastLifecycleFailure(run.slot, run.code);
        }
      }
    }
    this.publish({
      local: new Map(
        [...local].filter(
          ([key, mine]) => mine.status !== "errored" || !ranSince.has(key),
        ),
      ),
      stopping: new Set([...stopping].filter((runId) => up.has(runId))),
      seen: nowSeen,
    });
  }
}

// Only background post-create hooks toast. Teardown has retry UI and package
// scripts have a visible console.
function toastLifecycleFailure(
  slot: ScriptSlot,
  exitCode: number | null,
): void {
  if (activityKindOf(slot) !== "setup") return;
  toast.warning(`${slotLabel(slot)} didn't complete cleanly`, {
    description:
      exitCode === null
        ? "See the script console for details."
        : `Exited with code ${exitCode}.`,
  });
}

export const scriptsListAtom = Atom.family((deviceId: string) =>
  hostViewAtom({
    deviceId,
    view: (api) => api.view(scriptsContract, "watch", undefined),
  }),
);

export const scriptRunsAtom = Atom.family((deviceId: string) =>
  Atom.keepAlive(
    clientAtoms.atom((get) =>
      Effect.gen(function* () {
        const localDeviceId = get(localDeviceIdAtom);
        const local = deviceId === localDeviceId;
        if (!local) get(accountsLeftAtom);
        const api = yield* deviceApi(deviceId, localDeviceId);
        const runs = new ScriptRuns(
          get.registry,
          api,
          scriptsListAtom(deviceId),
          local,
        );
        get.mount(runs.state);
        yield* Stream.runForEach(
          api.pushes(scriptsContract, "stoppedForRemovedWorktree"),
          (info) =>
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

// Keeps a device's list read while no page shows it, so a setup that fails in
// the background is still told.
export function watchScriptRuns(
  registry: AtomRegistry.AtomRegistry,
  deviceId: string,
): void {
  registry.subscribe(
    scriptsListAtom(deviceId),
    (result) => {
      if (AsyncResult.isSuccess(result)) {
        scriptRunsOf(registry, deviceId).saw(result.value);
      }
    },
    { immediate: true },
  );
}
