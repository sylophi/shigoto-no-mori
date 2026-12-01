import {
  isContractError,
  isNoDirectConnectionError,
  isPeerRefusal,
  isRemoteCallError,
} from "@shigomori/contracts/errors";
import * as Cause from "effect/Cause";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import type { QueryClient } from "@tanstack/react-query";
import { Api, type ClientApi, type HostApi } from "./Api";

export const apiAtom = Atom.keepAlive(Atom.make<ClientApi | null>(null));

export const localDeviceIdAtom = Atom.keepAlive(Atom.make(""));

export const queryClientAtom = Atom.keepAlive(
  Atom.make<QueryClient | null>(null),
);

export const clientAtoms = Atom.runtime((get) => {
  const api = get(apiAtom);
  return api === null
    ? Layer.effect(
        Api,
        Effect.die(new Error("the boot seeds the client's api")),
      )
    : Layer.succeed(Api, api);
});

export const deviceApi = (deviceId: string, localDeviceId: string) =>
  Effect.map(Api, (api): HostApi =>
    deviceId === localDeviceId ? api : api.peerApi(deviceId),
  );

export const deviceStream = <A, E>(
  deviceId: string,
  localDeviceId: string,
  stream: (api: HostApi) => Stream.Stream<A, E>,
): Stream.Stream<A, E, Api> =>
  Stream.unwrap(Effect.map(deviceApi(deviceId, localDeviceId), stream));

// Incremented per host session landing so peer views and push atoms restart
// cleanly.
export const hostSessionAtom = Atom.family((_deviceId: string) =>
  Atom.keepAlive(Atom.make(0)),
);

// Incremented on sign-out so peer atoms reset even if a later account reuses a
// device id.
export const accountsLeftAtom = Atom.keepAlive(Atom.make(0));

const endsView = (error: unknown) =>
  isRemoteCallError(error) ||
  (isContractError(error) &&
    !isPeerRefusal(error) &&
    !isNoDirectConnectionError(error));

const REDIAL = Schedule.exponential("250 millis", 2).pipe(
  Schedule.modifyDelay(({ input, attempt, duration }) =>
    Effect.succeed(
      isPeerRefusal(input)
        ? Duration.min(
            Duration.times(Duration.seconds(2), 2 ** Math.max(attempt - 1, 0)),
            Duration.seconds(30),
          )
        : Duration.min(duration, Duration.seconds(2)),
    ),
  ),
);

// About 8 seconds on REDIAL's ladder, enough for a session still dialing at
// boot.
const PEER_TRIES = 7;

type PushedState<A> = {
  readonly read: Effect.Effect<A, unknown>;
  readonly push: Stream.Stream<A>;
};

// Drops the initial seed if a push arrived while reading so newer pushes are
// not overwritten.
function pushedState<A>({
  read,
  push,
}: PushedState<A>): Stream.Stream<A, unknown> {
  let pushes = 0;
  const seed = Effect.suspend(() => {
    const after = pushes;
    return Effect.map(read, (value) => ({ value, after }));
  });
  return Stream.merge(
    push.pipe(Stream.map((value) => ({ value, after: undefined }))),
    Stream.fromEffect(seed),
  ).pipe(
    Stream.filter((next) => {
      if (next.after === undefined) {
        pushes += 1;
        return true;
      }
      return next.after === pushes;
    }),
    Stream.map((next) => next.value),
  );
}

export const shellState = <A>(state: (api: ClientApi) => PushedState<A>) => {
  const memory = { seen: false };
  return redialing(
    Stream.unwrap(Effect.map(Api, (api) => pushedState(state(api)))),
    { peer: false, memory },
  );
};

export const hostStateAtom = <A>(
  deviceId: string,
  state: (api: HostApi) => PushedState<A>,
) => {
  const memory = { seen: false };
  return clientAtoms.atom((get) => {
    const localDeviceId = get(localDeviceIdAtom);
    const peer = deviceId !== localDeviceId;
    get(hostSessionAtom(deviceId));
    return redialing(
      deviceStream(deviceId, localDeviceId, (api) => pushedState(state(api))),
      { peer, memory },
    );
  });
};

export const heard = (what: string, follow: () => void) =>
  Effect.sync(follow).pipe(
    Effect.catchDefect((defect) =>
      Effect.logWarning(`a ${what} follower threw`, defect),
    ),
  );

export function valueNow<A>(
  registry: AtomRegistry.AtomRegistry,
  atom: Atom.Atom<AsyncResult.AsyncResult<A, unknown>>,
): A {
  const result = registry.get(atom);
  if (AsyncResult.isSuccess(result)) return result.value;
  throw AsyncResult.isFailure(result)
    ? Cause.squash(result.cause)
    : new Error("the atom answers when read");
}

// Unseen peer views give up after PEER_TRIES so unreachable peers surface an
// error. Seen ones keep redialing.
function redialing<A, R>(
  values: Stream.Stream<A, unknown, R>,
  options: { readonly peer: boolean; readonly memory: { seen: boolean } },
): Stream.Stream<A, never, R> {
  let failures = 0;
  return values.pipe(
    Stream.tap(() =>
      Effect.sync(() => {
        options.memory.seen = true;
        failures = 0;
      }),
    ),
    // Peer refusals are real answers that a permission change can resolve, not
    // transport failures.
    Stream.tapError((error) =>
      Effect.sync(() => {
        if (!isPeerRefusal(error)) failures += 1;
      }),
    ),
    Stream.catchIf(
      (error) =>
        endsView(error) ||
        (options.peer && !options.memory.seen && failures >= PEER_TRIES),
      (error) => Stream.die(error),
    ),
    Stream.retry(REDIAL),
  ) as Stream.Stream<A, never, R>;
}

export function hostViewAtom<A>(options: {
  readonly deviceId: string;
  readonly view: (api: HostApi) => Stream.Stream<A, unknown>;
  readonly onValue?: (value: A) => void;
  readonly onStop?: () => void;
  readonly idle?: Duration.Input;
}): Atom.Atom<AsyncResult.AsyncResult<A, unknown>> {
  const memory = { seen: false };
  return clientAtoms
    .atom((get) => {
      const localDeviceId = get(localDeviceIdAtom);
      const peer = options.deviceId !== localDeviceId;
      if (peer) get(hostSessionAtom(options.deviceId));
      return redialing(
        deviceStream(options.deviceId, localDeviceId, options.view),
        { peer, memory },
      ).pipe(
        Stream.tap((value) => Effect.sync(() => options.onValue?.(value))),
        Stream.ensuring(Effect.sync(() => options.onStop?.())),
      );
    })
    .pipe(Atom.setIdleTTL(options.idle ?? "1 minute")) as Atom.Atom<
    AsyncResult.AsyncResult<A, unknown>
  >;
}

// Atom.optimistic ignores waiting successes, which live streams always emit, so
// strip waiting. Uses Atom.readable instead of Atom.map so transition-end
// refreshes do not resubscribe the stream.
export function optimisticView<A, E>(
  view: Atom.Atom<AsyncResult.AsyncResult<A, E>>,
) {
  return Atom.optimistic(
    Atom.readable((get) => {
      const result = get(view);
      return AsyncResult.isSuccess(result) && result.waiting
        ? AsyncResult.success(result.value)
        : result;
    }),
  );
}

export function overlay<A, E>(
  registry: AtomRegistry.AtomRegistry,
  shown: ReturnType<typeof optimisticView<A, E>>,
  edit: (value: A) => A,
): {
  readonly replace: (edit: (value: A) => A) => void;
  readonly end: (failed?: boolean) => void;
} {
  const current = registry.get(shown);
  if (!AsyncResult.isSuccess(current)) {
    return { replace: () => {}, end: () => {} };
  }
  const base = current.value;
  const held = (next: (value: A) => A) =>
    AsyncResult.success<AsyncResult.AsyncResult<A, E>, unknown>(
      AsyncResult.success(next(base)),
      { waiting: true },
    );
  const transition = Atom.make<
    AsyncResult.AsyncResult<AsyncResult.AsyncResult<A, E>, unknown>
  >(held(edit));
  registry.set(shown, transition);
  let ended = false;
  return {
    replace: (next) => {
      if (!ended) registry.set(transition, held(next));
    },
    end: (failed = false) => {
      if (ended) return;
      ended = true;
      registry.set(
        transition,
        failed
          ? AsyncResult.failure(Cause.fail("the change failed"))
          : AsyncResult.success(AsyncResult.success(base)),
      );
    },
  };
}

export function layOver<A, E>(
  registry: AtomRegistry.AtomRegistry,
  shown: ReturnType<typeof optimisticView<A, E>>,
  view: Atom.Atom<AsyncResult.AsyncResult<A, E>>,
  edit: (value: A) => A,
  until: { caughtUp: (value: A) => boolean } | "next",
): void {
  const laid = overlay(registry, shown, edit);
  endWith(registry, view, laid, until);
}

export function endWith<A, E>(
  registry: AtomRegistry.AtomRegistry,
  view: Atom.Atom<AsyncResult.AsyncResult<A, E>>,
  laid: { readonly end: () => void },
  until: { caughtUp: (value: A) => boolean } | "next",
): void {
  let unsubscribe: (() => void) | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const end = () => {
    clearTimeout(timer);
    unsubscribe?.();
    laid.end();
  };
  if (until !== "next") timer = setTimeout(end, 5_000);
  unsubscribe = registry.subscribe(view, (result) => {
    if (!AsyncResult.isSuccess(result)) return;
    if (until === "next" || until.caughtUp(result.value)) end();
  });
}

export type ViewState<A> = {
  readonly data: A | undefined;
  readonly error: Error | null;
  readonly isError: boolean;
  readonly isPending: boolean;
  readonly isLoading: boolean;
};

export function viewStateOf<A>(
  result: AsyncResult.AsyncResult<A, unknown>,
  live: boolean,
): ViewState<A> {
  const data = AsyncResult.isSuccess(result)
    ? result.value
    : AsyncResult.getOrElse(result, () => undefined);
  const failure = AsyncResult.isFailure(result)
    ? Cause.squash(result.cause)
    : null;
  return {
    data,
    error:
      failure === null
        ? null
        : failure instanceof Error
          ? failure
          : new Error(String(failure)),
    isError: failure !== null,
    isPending: data === undefined && failure === null,
    isLoading: live && data === undefined && failure === null,
  };
}

export const noView: Atom.Atom<AsyncResult.AsyncResult<never, never>> =
  Atom.make(AsyncResult.initial<never, never>());
