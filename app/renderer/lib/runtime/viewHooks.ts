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
import { editsOver, noView, type ViewState, viewStateOf } from "./atoms";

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

// The view's value once it has one, however long that takes, or its failure.
// One that had already failed is asked again first.
export function valueOrFailureOf<A>(
  registry: AtomRegistry.AtomRegistry,
  view: Atom.Atom<AsyncResult.AsyncResult<A, unknown>>,
): Promise<A> {
  if (AsyncResultValue.isFailure(registry.get(view))) registry.refresh(view);
  return new Promise((resolve, reject) => {
    let settled = false;
    let unsubscribe: (() => void) | undefined;
    unsubscribe = registry.subscribe(
      view,
      (result) => {
        if (AsyncResultValue.isSuccess(result)) resolve(result.value);
        else if (AsyncResultValue.isFailure(result) && !result.waiting) {
          reject(Cause.squash(result.cause));
        } else return;
        settled = true;
        unsubscribe?.();
      },
      { immediate: true },
    );
    if (settled) unsubscribe();
  });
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

// Shows the edit over the view while the call runs, then until this window's
// view shows what the edit anticipated, which the call's answer alone doesn't
// promise.
export async function showing<A, R>(
  registry: AtomRegistry.AtomRegistry,
  view: Atom.Atom<AsyncResult.AsyncResult<A, unknown>>,
  edit: (value: A) => A,
  call: () => Promise<R>,
): Promise<R> {
  const edits = editsOver(view);
  const drop = () =>
    registry.update(edits, (laid) => laid.filter((one) => one !== edit));
  registry.update(edits, (laid) => [...laid, edit]);
  try {
    const answer = await call();
    void whenViewShows(registry, view, (value) =>
      Equal.equals(edit(value), value),
    ).then(drop);
    return answer;
  } catch (error) {
    drop();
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
