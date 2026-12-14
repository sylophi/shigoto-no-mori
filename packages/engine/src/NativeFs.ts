// The bundled helper (nativefs/) streams one entry per path in no particular
// order. A path it could not answer for is an entry with an `error`: the
// stream fails only when the helper itself does.
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

export class NativeFsError extends Schema.TaggedError<NativeFsError>()(
  "NativeFsError",
  {
    method: Schema.Literals([
      "clone",
      "exchange",
      "clearFlags",
      "xattrs",
      "cloneable",
      "lstat",
    ]),
    reason: Schema.Literals(["spawn", "exit", "output"]),
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `The filesystem helper failed (${this.method}, ${this.reason}).`;
  }
}

const EntryError = Schema.Struct({
  code: Schema.String,
  message: Schema.String,
});

const Failed = Schema.Struct({ path: Schema.String, error: EntryError });

const Cloned = Schema.Struct({ path: Schema.String });

const Xattrs = Schema.Struct({
  path: Schema.String,
  names: Schema.Array(Schema.String),
});

const Lstat = Schema.Struct({
  path: Schema.String,
  dev: Schema.Int,
  ino: Schema.Int,
  mode: Schema.Int,
  uid: Schema.Int,
  gid: Schema.Int,
  size: Schema.Int,
  ctimeSec: Schema.Int,
  ctimeNsec: Schema.Int,
  mtimeSec: Schema.Int,
  mtimeNsec: Schema.Int,
  flags: Schema.Int,
  blocks: Schema.Int,
  nlink: Schema.Int,
  privateBytes: Schema.optionalKey(Schema.Int),
});
export type LstatEntry = typeof Lstat.Type;

export const S_IFMT = 0o170000;
export const S_IFDIR = 0o040000;
export const S_IFREG = 0o100000;
export const S_IFLNK = 0o120000;

const Cloneability = Schema.Struct({
  path: Schema.String,
  cloneable: Schema.Boolean,
});

export type Entry<A> = A | typeof Failed.Type;

// Without `paths`, clearFlags, xattrs and lstat walk the whole tree, the root
// included as ".", and clone and cloneable answer for the root itself.
type Target = {
  readonly root: string;
  readonly paths?: readonly string[] | undefined;
};

export class NativeFs extends Context.Service<
  NativeFs,
  {
    // A destination must not exist, and its parent must.
    readonly clone: (input: {
      readonly from: string;
      readonly to: string;
      readonly paths?: readonly string[] | undefined;
    }) => Stream.Stream<Entry<typeof Cloned.Type>, NativeFsError>;
    // Swaps `a` and `b` in one step, so neither path is ever missing. Both must
    // be on one volume.
    readonly exchange: (input: {
      readonly a: string;
      readonly b: string;
    }) => Effect.Effect<Entry<typeof Cloned.Type>, NativeFsError>;
    readonly clearFlags: (
      input: Target,
    ) => Stream.Stream<Entry<typeof Cloned.Type>, NativeFsError>;
    // All but the one the OS stamps on whatever this process writes.
    readonly xattrs: (
      input: Target & { readonly strip?: boolean | undefined },
    ) => Stream.Stream<Entry<typeof Xattrs.Type>, NativeFsError>;
    // A symlink's own. `private` adds a regular file's private size where the
    // volume can tell. A folder the walk can't list answers twice, in either
    // order: its own entry and a failure for the same path.
    readonly lstat: (
      input: Target & {
        readonly private?: boolean | undefined;
        readonly skip?: ReadonlyArray<string> | undefined;
      },
    ) => Stream.Stream<Entry<typeof Lstat.Type>, NativeFsError>;
    readonly cloneable: (
      input: Target,
    ) => Stream.Stream<Entry<typeof Cloneability.Type>, NativeFsError>;
  }
>()("sm/engine/NativeFs") {}

type FailedEntry = typeof Failed.Type;

export const isFailed = (entry: unknown): entry is FailedEntry =>
  Predicate.isObject(entry) && "error" in entry;

// A path the helper had no answer for has no key.
export const lstatByPath = (
  nativeFs: NativeFs["Service"],
  root: string,
  paths: ReadonlyArray<string>,
) =>
  paths.length === 0
    ? Effect.succeed(new Map<string, LstatEntry>())
    : nativeFs.lstat({ root, paths }).pipe(
        Stream.runCollect,
        Effect.map(
          (entries) =>
            new Map(
              entries.flatMap((entry) =>
                isFailed(entry) ? [] : [[entry.path, entry] as const],
              ),
            ),
        ),
      );

const encoder = new TextEncoder();

const decodeJson = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Unknown),
);
const decodeFailed = Schema.decodeUnknownEffect(Failed);

// Dispatch on the presence of `error` before running Schema decoding so normal
// entries do not pay a failed Union branch on every line of large walks.
const lineOf = <A>(entry: Schema.Decoder<A>) => {
  const decodeEntry = Schema.decodeUnknownEffect(entry);
  return (line: string): Effect.Effect<FailedEntry | A, Schema.SchemaError> =>
    Effect.flatMap(
      decodeJson(line),
      (raw): Effect.Effect<FailedEntry | A, Schema.SchemaError> =>
        isFailed(raw) ? decodeFailed(raw) : decodeEntry(raw),
    );
};

// Resources/nativefs when packaged, dist-nativefs/nativefs in dev.
const make = (binary: string) =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

    // The roots after a `--`, so a root that starts with a dash stays a root.
    const run = <A>(
      method: NativeFsError["method"],
      verb: readonly string[],
      roots: readonly string[],
      paths: readonly string[] | undefined,
      decodeLine: (line: string) => Effect.Effect<A, Schema.SchemaError>,
    ): Stream.Stream<A, NativeFsError> => {
      const fail = (reason: NativeFsError["reason"]) => (cause: unknown) =>
        new NativeFsError({ method, reason, cause });
      return Stream.unwrap(
        Effect.gen(function* () {
          const handle = yield* spawner
            .spawn(
              ChildProcess.make(
                binary,
                [...verb, ...(paths ? ["-stdin"] : []), "--", ...roots],
                {
                  stdin: paths
                    ? Stream.make(encoder.encode(paths.join("\0")))
                    : "ignore",
                },
              ),
            )
            .pipe(Effect.mapError(fail("spawn")));
          const stderr = yield* handle.stderr.pipe(
            Stream.decodeText(),
            Stream.mkString,
            Effect.orElseSucceed(() => ""),
            Effect.forkScoped,
          );
          const exited = Effect.gen(function* () {
            const code = yield* handle.exitCode.pipe(
              Effect.mapError(fail("exit")),
            );
            if (code !== 0) {
              const said = yield* Fiber.join(stderr);
              return yield* fail("exit")(
                new Error(`exit ${code}: ${said.trim()}`),
              );
            }
          });
          return handle.stdout.pipe(
            Stream.mapError(fail("output")),
            Stream.decodeText(),
            Stream.splitLines,
            Stream.mapEffect((line) =>
              decodeLine(line).pipe(Effect.mapError(fail("output"))),
            ),
            Stream.concat(Stream.fromEffectDrain(exited)),
          );
        }),
      ).pipe(Stream.withSpan(`NativeFs.${method}`));
    };

    return NativeFs.of({
      clone: ({ from, to, paths }) =>
        run("clone", ["clone"], [from, to], paths, lineOf(Cloned)),
      exchange: Effect.fn("NativeFs.exchange")(function* ({ a, b }) {
        const line = yield* run(
          "exchange",
          ["exchange"],
          [a, b],
          undefined,
          lineOf(Cloned),
        ).pipe(Stream.runHead);
        if (Option.isNone(line)) {
          return yield* new NativeFsError({
            method: "exchange",
            reason: "output",
            cause: new Error("no line"),
          });
        }
        return line.value;
      }),
      clearFlags: ({ root, paths }) =>
        run("clearFlags", ["clear-flags"], [root], paths, lineOf(Cloned)),
      xattrs: ({ root, paths, strip }) =>
        run(
          "xattrs",
          ["xattrs", ...(strip ? ["-strip"] : [])],
          [root],
          paths,
          lineOf(Xattrs),
        ),
      lstat: ({ root, paths, private: withPrivate, skip = [] }) =>
        run(
          "lstat",
          [
            "lstat",
            ...(withPrivate ? ["-private"] : []),
            ...skip.flatMap((rel) => ["-skip", rel]),
          ],
          [root],
          paths,
          lineOf(Lstat),
        ),
      cloneable: ({ root, paths }) =>
        run("cloneable", ["cloneable"], [root], paths, lineOf(Cloneability)),
    });
  });

export const layer = (binary: string) => Layer.effect(NativeFs, make(binary));
