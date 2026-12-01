import type { CallsOf, OutputOf } from "@shigomori/contracts/contract";
import type {
  UnknownProjectError,
  UnknownWorktreeError,
} from "@shigomori/contracts/errors";
import {
  type ControlCloneResult,
  controlContract,
  ControlLeaveOutSchema,
  type ControlPeerWorktree,
  type ControlTransferResult,
} from "@shigomori/contracts/modules/control";
import {
  type SyncPullProgress,
  SyncSourceFateSchema,
} from "@shigomori/contracts/modules/sync";
import type { ViewInput } from "@shigomori/contracts/types";
import type * as Git from "@shigomori/engine/Git";
import * as Paths from "@shigomori/engine/Paths";
import type { RegisteredProject } from "@shigomori/engine/Registry";
import * as Worktrees from "@shigomori/engine/Worktrees";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import type * as Types from "effect/Types";
import * as Control from "./Control.ts";

export type TransferFlags = {
  readonly to?: string | undefined;
  readonly from?: string | undefined;
  readonly leaveOut?: string | undefined;
  readonly source?: string | undefined;
  readonly cloneInto?: string | undefined;
  readonly setup?: boolean | undefined;
  readonly noSetup?: boolean | undefined;
};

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

type NamedDevice = ControlPeerWorktree["device"];
type SourceOutcome = NonNullable<ControlTransferResult["source"]>;

type ControlCall = CallsOf<typeof controlContract>;
type Answer<
  K extends (ControlCall["_tag"] extends `control:${infer N}` ? N : never),
> = OutputOf<Extract<ControlCall, { readonly _tag: `control:${K}` }>>["Type"];
type MirrorStop = Answer<"mirrorStop">;
type MirrorList = Answer<"mirrors">;
type DeviceList = Answer<"devices">;

type Ok<T> = Readonly<T> & { readonly ok: true };
type WithCaveats<T> = Ok<T> & { readonly caveats: ReadonlyArray<string> };

type Transferred = {
  readonly document: WithCaveats<ControlTransferResult>;
  readonly headline: string;
  readonly result: ControlTransferResult;
};

type Cloned = {
  readonly document: WithCaveats<ControlCloneResult>;
  readonly headline: string;
  readonly result: ControlCloneResult;
};

type PeerWorktrees = {
  readonly document: ReadonlyArray<
    ControlPeerWorktree["worktree"] & { readonly device: NamedDevice }
  >;
  readonly project: RegisteredProject;
  readonly unreachable: ReadonlyArray<string>;
};

type Unmirrored = {
  readonly document: WithCaveats<MirrorStop>;
  readonly worktree: Worktrees.WorktreeIdentity;
};

type ResolveError =
  | Worktrees.TargetError
  | UnknownWorktreeError
  | UnknownProjectError
  | Git.GitError;

type ReadError = Control.ControlError;

type TransferError = TransferRefused | ResolveError | ReadError;

type ProjectRef = Pick<Worktrees.Target, "project" | "projectId">;

type CloneInput = {
  readonly project: string;
  readonly from?: string | undefined;
  readonly to?: string | undefined;
  readonly into?: string | undefined;
};

export class Transfer extends Context.Service<
  Transfer,
  {
    readonly send: (
      here: Worktrees.Here,
      target: Worktrees.Target,
      flags: TransferFlags,
      onProgress: OnProgress,
    ) => Effect.Effect<Transferred, TransferError>;
    readonly bring: (
      here: Worktrees.Here,
      target: Worktrees.Target,
      flags: TransferFlags,
      onProgress: OnProgress,
    ) => Effect.Effect<Transferred, TransferError>;
    readonly mirror: (
      here: Worktrees.Here,
      target: Worktrees.Target,
      flags: TransferFlags,
      onProgress: OnProgress,
    ) => Effect.Effect<Transferred, TransferError>;
    readonly cloneProject: (
      here: Worktrees.Here,
      input: CloneInput,
      onProgress: OnProgress,
    ) => Effect.Effect<Cloned, TransferError>;
    readonly unmirror: (
      here: Worktrees.Here,
      target: Worktrees.Target,
      options: { readonly force: boolean },
    ) => Effect.Effect<Unmirrored, ResolveError | ReadError | StopUnconfirmed>;
    readonly mirrors: Effect.Effect<Ok<MirrorList>, ReadError>;
    readonly devices: (
      here: Worktrees.Here,
      ref: ProjectRef,
    ) => Effect.Effect<Ok<DeviceList>, ResolveError | ReadError>;
    readonly peerWorktrees: (
      here: Worktrees.Here,
      ref: Pick<Worktrees.Target, "project" | "projectId"> & {
        readonly from?: string | undefined;
      },
    ) => Effect.Effect<
      PeerWorktrees,
      TransferRefused | ResolveError | ReadError
    >;
  }
>()("sm/cli/Transfer") {}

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
  flags: TransferFlags,
  options: {
    readonly device: string | undefined;
    readonly mirror: boolean;
    readonly sent: boolean;
    readonly binary: string;
  },
): Effect.Effect<TransferOptions, TransferRefused> => {
  const fail = (reason: TransferRefused["reason"]) =>
    Effect.fail(refused(options.binary, reason));
  const input: Types.Mutable<TransferOptions> = {};
  if (options.device !== undefined && options.device !== "") {
    input["device"] = options.device;
  }
  if (options.mirror) input["mirror"] = true;
  const rule = flags.leaveOut ?? "";
  if (rule !== "") {
    if (!isLeaveOut(rule)) return fail("leave-out");
    input["leaveOut"] = rule;
  }
  if (flags.setup === true && flags.noSetup === true) return fail("setup-both");
  if (flags.setup === true) input["setup"] = true;
  if (flags.noSetup === true) input["setup"] = false;
  const fate = flags.source ?? "";
  if (fate !== "") {
    if (options.mirror) return fail("mirror-source");
    if (!isSourceFate(fate)) return fail("source");
    input["source"] = fate;
  }
  if (flags.cloneInto !== undefined) {
    if (!options.sent) return fail("clone-into-bring");
    if (flags.cloneInto.trim() === "") return fail("clone-into-blank");
    input["cloneInto"] = flags.cloneInto;
  }
  return Effect.succeed(input);
};

const SOURCE_FATE_DONE: Partial<Record<SourceOutcome["fate"], string>> = {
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

const appDocument = <T extends object>(answer: T): Ok<T> => ({
  ...answer,
  ok: true,
});

const make = Effect.gen(function* () {
  const app = (yield* Control.Control).client(controlContract);
  const worktrees = yield* Worktrees.Worktrees;
  const paths = yield* Paths.Paths;
  const { binaryName: binary } = paths;
  const path = yield* Path.Path;

  // Refuse blank --to/--from so an unset shell var does not fall back to the
  // default device.
  const checkDeviceFlags = (flags: TransferFlags) => {
    for (const name of ["to", "from"] as const) {
      const value = flags[name];
      if (value !== undefined && value.trim() === "") {
        return Effect.fail(refused(binary, "blank-device", name));
      }
    }
    return Effect.void;
  };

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
    transfer: Effect.Effect<ControlTransferResult, ReadError>,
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
    here: Worktrees.Here,
    target: Worktrees.Target,
    flags: TransferFlags,
    mirror: boolean,
    onProgress: OnProgress,
  ) {
    const located = yield* worktrees.resolve(here, target);
    const input = yield* transferOptions(flags, {
      device: flags.to,
      mirror,
      sent: true,
      binary,
    });
    return yield* transferred(
      app.send(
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
    here: Worktrees.Here,
    target: Worktrees.Target,
    flags: TransferFlags,
    mirror: boolean,
    onProgress: OnProgress,
  ) {
    const project = yield* worktrees.resolveProjectRef(here, target);
    const wanted = target.ref ?? "";
    if (wanted === "") return yield* refused(binary, "no-worktree");
    const input = yield* transferOptions(flags, {
      device: flags.from,
      mirror,
      sent: false,
      binary,
    });
    return yield* transferred(
      app.bring(
        { ...input, projectId: project.id, worktree: wanted },
        progressOf(onProgress),
      ),
      { mirror, sent: false },
    );
  });

  const send = Effect.fn("Transfer.send")(function* (
    here: Worktrees.Here,
    target: Worktrees.Target,
    flags: TransferFlags,
    onProgress: OnProgress,
  ) {
    yield* checkDeviceFlags(flags);
    if ((flags.from ?? "") !== "") {
      return yield* refused(binary, "send-direction");
    }
    return yield* runSend(here, target, flags, false, onProgress);
  });

  const bring = Effect.fn("Transfer.bring")(function* (
    here: Worktrees.Here,
    target: Worktrees.Target,
    flags: TransferFlags,
    onProgress: OnProgress,
  ) {
    yield* checkDeviceFlags(flags);
    if ((flags.to ?? "") !== "") {
      return yield* refused(binary, "bring-direction");
    }
    return yield* runBring(here, target, flags, false, onProgress);
  });

  const mirror = Effect.fn("Transfer.mirror")(function* (
    here: Worktrees.Here,
    target: Worktrees.Target,
    flags: TransferFlags,
    onProgress: OnProgress,
  ) {
    yield* checkDeviceFlags(flags);
    const from = flags.from ?? "";
    if ((flags.to ?? "") !== "" && from !== "") {
      return yield* refused(binary, "mirror-both");
    }
    return from === ""
      ? yield* runSend(here, target, flags, true, onProgress)
      : yield* runBring(here, target, flags, true, onProgress);
  });

  const cloneProject = Effect.fn("Transfer.cloneProject")(function* (
    here: Worktrees.Here,
    input: CloneInput,
    onProgress: OnProgress,
  ) {
    yield* checkDeviceFlags(input);
    const from = input.from ?? "";
    const to = input.to ?? "";
    if (from !== "" && to !== "") return yield* refused(binary, "clone-both");
    if (input.into !== undefined && input.into.trim() === "") {
      return yield* refused(binary, "into-blank");
    }
    // Resolve local --into against cwd, but send remote paths as typed so ~
    // expands on the peer.
    const cloneInto =
      input.into === undefined
        ? {}
        : {
            cloneInto:
              to === ""
                ? path.resolve(here.cwd, paths.expandHome(input.into))
                : input.into,
          };
    const result = yield* app.clone(
      to === ""
        ? {
            _tag: "from",
            project: input.project,
            ...(from === "" ? {} : { device: from }),
            ...cloneInto,
          }
        : {
            _tag: "to",
            projectId: (yield* worktrees.resolveProject(here, input.project))
              .id,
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

  const unmirror = Effect.fn("Transfer.unmirror")(function* (
    here: Worktrees.Here,
    target: Worktrees.Target,
    options: { readonly force: boolean },
  ) {
    const located = yield* worktrees.resolve(here, target);
    const stopped = yield* app
      .mirrorStop({
        projectId: located.project.id,
        worktreeId: located.worktree.id,
        ...(options.force ? { force: true } : {}),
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

  const mirrors = app
    .mirrors()
    .pipe(Effect.map(appDocument), Effect.withSpan("Transfer.mirrors"));

  const devices = Effect.fn("Transfer.devices")(function* (
    here: Worktrees.Here,
    ref: ProjectRef,
  ) {
    const scoped =
      (ref.project ?? "") !== "" ||
      (ref.projectId ?? "") !== "" ||
      here.current !== undefined;
    const input = scoped
      ? { projectId: (yield* worktrees.resolveProjectRef(here, ref)).id }
      : {};
    return appDocument(yield* app.devices(input));
  });

  const peerWorktrees = Effect.fn("Transfer.peerWorktrees")(function* (
    here: Worktrees.Here,
    ref: Pick<Worktrees.Target, "project" | "projectId"> & {
      readonly from?: string | undefined;
    },
  ) {
    yield* checkDeviceFlags({ from: ref.from });
    const project = yield* worktrees.resolveProjectRef(here, ref);
    const from = ref.from ?? "";
    const listed = yield* app.peerWorktrees(
      from === ""
        ? { projectId: project.id }
        : { projectId: project.id, device: from },
    );
    return {
      document: listed.worktrees.map(({ device, worktree }) => ({
        ...worktree,
        device,
      })),
      project,
      unreachable: listed.unreachable,
    };
  });

  return Transfer.of({
    send,
    bring,
    mirror,
    cloneProject,
    unmirror,
    mirrors,
    devices,
    peerWorktrees,
  });
});

export const layer = Layer.effect(Transfer, make);
