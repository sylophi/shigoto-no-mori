import { isModuleOutdatedError } from "@shigomori/contracts/errors";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import type * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Cause from "effect/Cause";
import * as Equal from "effect/Equal";
import * as AsyncResultValue from "effect/reactivity/AsyncResult";
import { use, useEffect, useEffectEvent } from "react";
import { notifyError } from "@/lib/toast";
import {
  noView,
  type optimisticView,
  type ViewState,
  viewStateOf,
} from "./atoms";

export type LiveViewState<A> = ViewState<A> & {
  readonly refetch: () => void;
};

export function useView<A>(
  view: Atom.Atom<AsyncResult.AsyncResult<A, unknown>> | null,
): LiveViewState<A> {
  const registry = use(RegistryContext);
  return {
    ...viewStateOf(useAtomValue(view ?? noView), view !== null),
    refetch: () => {
      if (view !== null) registry.refresh(view);
    },
  };
}

// Once per failure, for a view this window cannot do without.
export function useViewErrorToast(
  state: Pick<ViewState<unknown>, "error">,
  title: string,
) {
  // By its message: a failure that is not an Error is wrapped afresh on
  // every render.
  const message = state.error?.message ?? null;
  const toast = useEffectEvent(() => notifyError(title, state.error));
  // A peer on another release refuses the views of what changed, which its
  // status and the banner over its pages already say.
  const quiet = isModuleOutdatedError(state.error);
  useEffect(() => {
    if (message !== null && !quiet) toast();
  }, [message, quiet]);
}

export function firstValueOf<A>(
  registry: AtomRegistry.AtomRegistry,
  view: Atom.Atom<AsyncResult.AsyncResult<A, unknown>>,
): Promise<A | undefined> {
  let value: A | undefined;
  return whenViewShows(registry, view, (shown) => {
    value = shown;
    return true;
  }).then(() => value);
}

// After five seconds it settles whatever the view shows: the caller goes
// on as it would with a list a moment stale.
export function whenViewShows<A>(
  registry: AtomRegistry.AtomRegistry,
  view: Atom.Atom<AsyncResult.AsyncResult<A, unknown>>,
  shows: (value: A) => boolean,
): Promise<void> {
  return new Promise((resolve) => {
    let done = false;
    let unsubscribe: (() => void) | undefined;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      unsubscribe?.();
      resolve();
    };
    const timer = setTimeout(finish, 5_000);
    unsubscribe = registry.subscribe(
      view,
      (result) => {
        if (AsyncResultValue.isSuccess(result) && shows(result.value)) {
          finish();
        }
      },
      { immediate: true },
    );
    if (done) unsubscribe();
  });
}

// Shows the edit over the view (`shown` is what the window reads) while the
// call runs, then until this window's view shows what the edit anticipated,
// which the call's answer alone doesn't promise.
export async function showing<A, E, R>(
  registry: AtomRegistry.AtomRegistry,
  view: Atom.Atom<AsyncResult.AsyncResult<A, E>>,
  shown: ReturnType<typeof optimisticView<A, E>>,
  edit: (value: A) => A,
  call: () => Promise<R>,
): Promise<R> {
  const current = registry.get(shown);
  if (!AsyncResultValue.isSuccess(current)) return call();
  const laid = Atom.make<
    AsyncResult.AsyncResult<AsyncResult.AsyncResult<A, E>, unknown>
  >(
    AsyncResultValue.success<AsyncResult.AsyncResult<A, E>, unknown>(
      AsyncResultValue.success(edit(current.value)),
      { waiting: true },
    ),
  );
  registry.set(shown, laid);
  try {
    const answer = await call();
    void whenViewShows(registry, view, (value) =>
      Equal.equals(edit(value), value),
    ).then(() => registry.set(laid, AsyncResultValue.success(current)));
    return answer;
  } catch (error) {
    registry.set(laid, AsyncResultValue.failure(Cause.fail(error)));
    throw error;
  }
}

export function useRegistry(): AtomRegistry.AtomRegistry {
  return use(RegistryContext);
}

// One atom, so the array keeps its identity while none of them changed.
const SEPARATOR = "\u0001";

export function viewsOf<A>(
  atomOf: (key: string) => Atom.Atom<AsyncResult.AsyncResult<A, unknown>>,
) {
  return Atom.family((joined: string) =>
    Atom.readable((get) =>
      joined === ""
        ? []
        : joined
            .split(SEPARATOR)
            .map((key) => (key === "" ? get(noView) : get(atomOf(key)))),
    ),
  );
}

export function useViews<A>(
  views: ReturnType<typeof viewsOf<A>>,
  keys: readonly (string | null)[],
): readonly ViewState<A>[] {
  const joined = keys.map((key) => key ?? "").join(SEPARATOR);
  const results = useAtomValue(
    views(joined),
  ) as readonly AsyncResult.AsyncResult<A, unknown>[];
  return results.map((result, at) =>
    viewStateOf(result, joined.split(SEPARATOR)[at] !== ""),
  );
}
