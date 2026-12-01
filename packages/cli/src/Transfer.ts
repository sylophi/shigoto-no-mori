import {
  controlContract,
  ControlLeaveOutSchema,
  type ControlTransferResult,
} from "@shigomori/contracts/modules/control";
import {
  type SyncPullProgress,
  SyncSourceFateSchema,
} from "@shigomori/contracts/modules/sync";
import type { ViewInput } from "@shigomori/contracts/types";
import * as Paths from "@shigomori/engine/Paths";
import * as Worktrees from "@shigomori/engine/Worktrees";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import type * as Types from "effect/Types";
import type * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import * as Control from "./Control.ts";
import { given, here, worktreeArgs, worktreeTarget } from "./here.ts";

export const transferFlags = {
  ...worktreeArgs,
  to: Flag.String("to").pipe(Flag.optional),
  from: Flag.String("from").pipe(Flag.optional),
  leaveOut: Flag.String("leave-out").pipe(Flag.optional),
  source: Flag.String("source").pipe(Flag.optional),
  cloneInto: Flag.String("clone-into").pipe(Flag.optional),
  setup: Flag.Boolean("setup").pipe(Flag.withDefault(false)),
  noSetup: Flag.Boolean("no-setup").pipe(Flag.withDefault(false)),
};

type TransferInput = Command.Command.Config.Infer<typeof transferFlags>;

type ProgressDocument = Readonly<SyncPullProgress> & {
  readonly event: "progress";
};
type Progress = {
  readonly document: ProgressDocument;
  readonly line: string | undefined;
};

export type OnProgress = (progress: Progress) => Effect.Effect<void>;

class TransferRefused extends Schema.TaggedError<TransferRefused>()(
  "TransferRefused",
  {
    reason: Schema.Literals([
      "blank-device",
      "send-direction",
      "bring-direction",
      "mirror-both",
      "clone-both",
      "no-worktree",
      "leave-out",
      "setup-both",
      "mirror-source",
      "source",
      "clone-into-bring",
      "clone-into-blank",
      "into-blank",
    ]),
    flag: Schema.String,
    binary: Schema.String,
  },
) {
  get usage(): boolean {
    return true;
  }

  override get message(): string {
    const bin = this.binary;
    switch (this.reason) {
      case "blank-device":
        return `--${this.flag} needs a device: its name, the start of its name, or its id (${bin} devices).`;
      case "send-direction":
        return `send goes --to a device. To move one here: ${bin} worktrees bring <worktree> --from <device>.`;
      case "bring-direction":
        return `bring comes --from a device. To move one there: ${bin} worktrees send [<name>] --to <device>.`;
      case "mirror-both":
        return "A mirror goes one way: --to a device, or --from one.";
      case "clone-both":
        return "A clone goes one way: --to a device, or --from one.";
      case "no-worktree":
        return `Which worktree? \`${bin} worktrees list --remote\` shows what your other devices hold.`;
      case "leave-out":
        return "--leave-out is nothing or gitignored.";
      case "setup-both":
        return "--setup and --no-setup can't both be given.";
      case "mirror-source":
        return "--source is for send and bring. A mirror keeps its original.";
      case "source":
        return "--source is keep, shelve, or teardown.";
      case "clone-into-bring":
        return "--clone-into is for send and mirror --to. A bring lands in this device's own checkout.";
      case "clone-into-blank":
        return "--clone-into needs a folder on the other device, the one its checkout of the repo goes in.";
      case "into-blank":
        return "--into needs a folder, the one the checkout goes in.";
    }
  }
}

class StopUnconfirmed extends Schema.TaggedError<StopUnconfirmed>()(
  "StopUnconfirmed",
  { said: Schema.String, binary: Schema.String },
) {
  override get message(): string {
    return `${this.said}\nStopping removes the copy, so make sure both sides hold the work (${this.binary} worktrees mirrors), or pass -f to stop anyway.`;
  }
  get documentCode(): string {
    return "stop-unconfirmed";
  }
}

const refused = (
  binary: string,
  reason: TransferRefused["reason"],
  flagName = "",
) => new TransferRefused({ reason, flag: flagName, binary });

type TransferOptions = Omit<
  ViewInput<typeof controlContract, "send">,
  "projectId" | "worktreeId"
>;
const isLeaveOut = Schema.is(ControlLeaveOutSchema);
const isSourceFate = Schema.is(SyncSourceFateSchema);

const transferOptions = (
  flags: TransferInput,
  options: {
    readonly device: Option.Option<string>;
    readonly mirror: boolean;
    readonly sent: boolean;
    readonly binary: string;
  },
): Effect.Effect<TransferOptions, TransferRefused> => {
  const fail = (reason: TransferRefused["reason"]) =>
    Effect.fail(refused(options.binary, reason));
  const input: Types.Mutable<TransferOptions> = {};
  const device = Option.getOrElse(options.device, () => "");
  if (device !== "") input["device"] = device;
  if (options.mirror) input["mirror"] = true;
  const rule = Option.getOrElse(flags.leaveOut, () => "");
  if (rule !== "") {
    if (!isLeaveOut(rule)) return fail("leave-out");
    input["leaveOut"] = rule;
  }
  if (flags.setup && flags.noSetup) return fail("setup-both");
  if (flags.setup) input["setup"] = true;
  if (flags.noSetup) input["setup"] = false;
  const fate = Option.getOrElse(flags.source, () => "");
  if (fate !== "") {
    if (options.mirror) return fail("mirror-source");
    if (!isSourceFate(fate)) return fail("source");
    input["source"] = fate;
  }
  if (Option.isSome(flags.cloneInto)) {
    if (!options.sent) return fail("clone-into-bring");
    if (flags.cloneInto.value.trim() === "") return fail("clone-into-blank");
    input["cloneInto"] = flags.cloneInto.value;
  }
  return Effect.succeed(input);
};

const SOURCE_FATE_DONE: Partial<
  Record<typeof SyncSourceFateSchema.Type, string>
> = {
  shelve: "shelved",
  teardown: "removed",
};
export const sourceFateDone = (fate: string): string =>
  isSourceFate(fate) ? (SOURCE_FATE_DONE[fate] ?? "") : "";

const caveatsOf = (result: ControlTransferResult): ReadonlyArray<string> => [
  ...(result.captured && !result.dirtyApplied
    ? [
        "the uncommitted changes did not apply on the copy, so they exist only on the source",
      ]
    : []),
  ...((result.files?.error ?? "") !== ""
    ? [`the ignored files did not all cross: ${result.files?.error}`]
    : []),
  ...(result.source !== undefined && !result.source.done
    ? [
        `the source was not ${sourceFateDone(result.source.fate)}: ${result.source.error ?? ""}`,
      ]
    : []),
];

const headlineOf = (
  result: ControlTransferResult,
  direction: { readonly mirror: boolean; readonly sent: boolean },
): string => {
  const name = result.worktree.name;
  const device = `"${result.device.name}"`;
  if (result.alreadyMirrored) {
    return `${name} is already mirrored with ${device}`;
  }
  const headline = direction.mirror
    ? direction.sent
      ? `mirroring ${name} to ${device}`
      : `mirroring ${name} from ${device}`
    : direction.sent
      ? `sent ${name} to ${device}`
      : `brought ${name} from ${device}`;
  return result.cloned === undefined
    ? headline
    : `${headline}, having added ${result.cloned.name} at ${result.cloned.path} on ${device} first`;
};

const STEP_LABELS: ReadonlyMap<string, string> = new Map([
  ["clone", "cloning the repo"],
  ["capture", "capturing uncommitted changes"],
  ["transfer", "transferring commits"],
  ["create", "creating the worktree"],
  ["apply", "applying uncommitted changes"],
  ["files", "copying ignored files"],
]);

const stepLine = ({ step, createPhase }: SyncPullProgress): string => {
  const label = STEP_LABELS.get(step) ?? step;
  return createPhase === undefined ? label : `${label} (${createPhase})`;
};

const appDocument = <T extends object>(answer: T) => ({
  ...answer,
  ok: true as const,
});

const app = Effect.map(Control.Control, (control) =>
  control.client(controlContract),
);
const binaryName = Effect.map(Paths.Paths, (paths) => paths.binaryName);

// Refuse blank --to/--from so an unset shell var does not fall back to the default device.
const checkDeviceFlags = Effect.fn(function* (flags: {
  readonly to?: Option.Option<string>;
  readonly from?: Option.Option<string>;
}) {
  for (const name of ["to", "from"] as const) {
    if (Option.exists(flags[name] ?? Option.none(), (v) => v.trim() === "")) {
      return yield* refused(yield* binaryName, "blank-device", name);
    }
  }
});

const progressOf = (onProgress: OnProgress) => {
  let last = "";
  return (pushed: SyncPullProgress) => {
    const line = stepLine(pushed);
    const fresh = line !== last;
    if (fresh) last = line;
    return onProgress({
      document: { ...pushed, event: "progress" },
      line: fresh ? line : undefined,
    });
  };
};

const transferred = Effect.fn(function* (
  transfer: Effect.Effect<ControlTransferResult, Control.ControlError>,
  direction: { readonly mirror: boolean; readonly sent: boolean },
) {
  const result = yield* transfer;
  return {
    document: { ...appDocument(result), caveats: caveatsOf(result) },
    headline: headlineOf(result, direction),
    result,
  };
});

const runSend = Effect.fn(function* (
  flags: TransferInput,
  mirror: boolean,
  onProgress: OnProgress,
) {
  const located = yield* (yield* Worktrees.Worktrees).resolve(
    yield* here,
    worktreeTarget(flags),
  );
  const input = yield* transferOptions(flags, {
    device: flags.to,
    mirror,
    sent: true,
    binary: yield* binaryName,
  });
  return yield* transferred(
    (yield* app).send(
      {
        ...input,
        projectId: located.project.id,
        worktreeId: located.worktree.id,
      },
      progressOf(onProgress),
    ),
    { mirror, sent: true },
  );
});

const runBring = Effect.fn(function* (
  flags: TransferInput,
  mirror: boolean,
  onProgress: OnProgress,
) {
  const binary = yield* binaryName;
  const target = worktreeTarget(flags);
  const project = yield* (yield* Worktrees.Worktrees).resolveProjectRef(
    yield* here,
    target,
  );
  const wanted = target.ref ?? "";
  if (wanted === "") return yield* refused(binary, "no-worktree");
  const input = yield* transferOptions(flags, {
    device: flags.from,
    mirror,
    sent: false,
    binary,
  });
  return yield* transferred(
    (yield* app).bring(
      { ...input, projectId: project.id, worktree: wanted },
      progressOf(onProgress),
    ),
    { mirror, sent: false },
  );
});

const named = (flag: Option.Option<string>) => Option.isSome(given(flag));

export const send = Effect.fn("Transfer.send")(function* (
  flags: TransferInput,
  onProgress: OnProgress,
) {
  yield* checkDeviceFlags(flags);
  if (named(flags.from)) {
    return yield* refused(yield* binaryName, "send-direction");
  }
  return yield* runSend(flags, false, onProgress);
});

export const bring = Effect.fn("Transfer.bring")(function* (
  flags: TransferInput,
  onProgress: OnProgress,
) {
  yield* checkDeviceFlags(flags);
  if (named(flags.to)) {
    return yield* refused(yield* binaryName, "bring-direction");
  }
  return yield* runBring(flags, false, onProgress);
});

export const mirror = Effect.fn("Transfer.mirror")(function* (
  flags: TransferInput,
  onProgress: OnProgress,
) {
  yield* checkDeviceFlags(flags);
  if (named(flags.to) && named(flags.from)) {
    return yield* refused(yield* binaryName, "mirror-both");
  }
  return named(flags.from)
    ? yield* runBring(flags, true, onProgress)
    : yield* runSend(flags, true, onProgress);
});

export const cloneProject = Effect.fn("Transfer.cloneProject")(function* (
  input: {
    readonly project: string;
    readonly from: Option.Option<string>;
    readonly to: Option.Option<string>;
    readonly into: Option.Option<string>;
  },
  onProgress: OnProgress,
) {
  yield* checkDeviceFlags(input);
  const binary = yield* binaryName;
  const from = Option.getOrElse(input.from, () => "");
  const to = Option.getOrElse(input.to, () => "");
  if (from !== "" && to !== "") return yield* refused(binary, "clone-both");
  if (Option.exists(input.into, (into) => into.trim() === "")) {
    return yield* refused(binary, "into-blank");
  }
  const at = yield* here;
  const paths = yield* Paths.Paths;
  const path = yield* Path.Path;
  // Resolve local --into against cwd, but send remote paths as typed so ~ expands on the peer.
  const cloneInto = Option.match(input.into, {
    onNone: () => ({}),
    onSome: (into) => ({
      cloneInto:
        to === "" ? path.resolve(at.cwd, paths.expandHome(into)) : into,
    }),
  });
  const result = yield* (yield* app).clone(
    to === ""
      ? {
          _tag: "from",
          project: input.project,
          ...(from === "" ? {} : { device: from }),
          ...cloneInto,
        }
      : {
          _tag: "to",
          projectId: (yield* (yield* Worktrees.Worktrees).resolveProject(
            at,
            input.project,
          )).id,
          device: to,
          ...cloneInto,
        },
    progressOf(onProgress),
  );
  const { settings, files } = result;
  return {
    document: {
      ...appDocument(result),
      caveats: [
        ...(settings.copied
          ? []
          : [`its settings did not come along: ${settings.error ?? ""}`]),
        ...((files?.error ?? "") !== ""
          ? [`the carry-over files did not all cross: ${files?.error}`]
          : []),
        ...((files?.conflicts ?? 0) > 0
          ? [
              `${files?.conflicts} carry-over ${files?.conflicts === 1 ? "path" : "paths"} kept the checkout's own version`,
            ]
          : []),
      ],
    },
    headline:
      to === ""
        ? `cloned ${result.project.name} from "${result.device.name}"`
        : `cloned ${result.project.name} onto "${result.device.name}"`,
    result,
  };
});

export const unmirror = Effect.fn("Transfer.unmirror")(function* (
  input: Parameters<typeof worktreeTarget>[0] & { readonly force: boolean },
) {
  const binary = yield* binaryName;
  const located = yield* (yield* Worktrees.Worktrees).resolve(
    yield* here,
    worktreeTarget(input),
  );
  const stopped = yield* (yield* app)
    .mirrorStop({
      projectId: located.project.id,
      worktreeId: located.worktree.id,
      ...(input.force ? { force: true } : {}),
    })
    .pipe(
      Effect.catchTags({
        ControlRefused: (error) =>
          error.code === "stop-unconfirmed"
            ? Effect.fail(new StopUnconfirmed({ said: error.said, binary }))
            : Effect.fail(error),
      }),
    );
  return {
    document: {
      ...appDocument(stopped),
      caveats:
        (stopped.copyStayed ?? "") === "" ? [] : [stopped.copyStayed ?? ""],
    },
    worktree: located.worktree,
  };
});

export const mirrors = Effect.flatMap(app, (control) => control.mirrors()).pipe(
  Effect.map(appDocument),
  Effect.withSpan("Transfer.mirrors"),
);

export const devices = Effect.fn("Transfer.devices")(function* (
  at: Worktrees.Here,
  ref: Pick<Worktrees.Target, "project" | "projectId">,
) {
  const scoped =
    (ref.project ?? "") !== "" ||
    (ref.projectId ?? "") !== "" ||
    at.current !== undefined;
  const input = scoped
    ? {
        projectId: (yield* (yield* Worktrees.Worktrees).resolveProjectRef(
          at,
          ref,
        )).id,
      }
    : {};
  return appDocument(yield* (yield* app).devices(input));
});

export const peerWorktrees = Effect.fn("Transfer.peerWorktrees")(
  function* (input: {
    readonly project: Option.Option<string>;
    readonly projectId: Option.Option<string>;
    readonly from: Option.Option<string>;
  }) {
    yield* checkDeviceFlags(input);
    const project = yield* (yield* Worktrees.Worktrees).resolveProjectRef(
      yield* here,
      {
        project: Option.getOrUndefined(given(input.project)),
        projectId: Option.getOrUndefined(given(input.projectId)),
      },
    );
    const listed = yield* (yield* app).peerWorktrees({
      projectId: project.id,
      ...Option.match(given(input.from), {
        onNone: () => ({}),
        onSome: (device) => ({ device }),
      }),
    });
    return {
      document: listed.worktrees.map(({ device, worktree }) => ({
        ...worktree,
        device,
      })),
      project,
      unreachable: listed.unreachable,
    };
  },
);
