// A change is a patch of its own keys, applied by the store's owner over the
// config as it stands, so one window's write never puts back what another
// changed.
import { clientConfigContract } from "@shigomori/contracts/modules/clientConfig";
import type { ClientConfig } from "@shigomori/contracts/schemas";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Stream from "effect/Stream";
import { Api } from "@/lib/runtime/Api";
import { clientAtoms } from "@/lib/runtime/atoms";
import type { RendererApi } from "@/lib/runtime/pageApi";
import {
  firstValueOf,
  type LiveViewState,
  useRegistry,
  useView,
  useViewErrorToast,
  whenViewShows,
} from "@/lib/runtime/viewHooks";

const storedAtom = Atom.keepAlive(
  clientAtoms.atom(
    Stream.unwrap(
      Effect.map(Api, (api) =>
        api.view(clientConfigContract, "watch", undefined),
      ),
    ).pipe(Stream.retry(Schedule.spaced("1 second"))),
  ),
) as Atom.Atom<AsyncResult.AsyncResult<ClientConfig, unknown>>;

const pendingAtom = Atom.keepAlive(
  Atom.make<ReadonlyArray<Partial<ClientConfig>>>([]),
);

const applied = (
  config: ClientConfig,
  patch: Partial<ClientConfig>,
): ClientConfig => {
  const next: Record<string, unknown> = { ...config };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) delete next[key];
    else next[key] = value;
  }
  return next as ClientConfig;
};

const clientConfigAtom = Atom.readable((get) => {
  const stored = get(storedAtom);
  const pending = get(pendingAtom);
  return AsyncResult.map(stored, (config) => pending.reduce(applied, config));
});

export function useClientConfig(): LiveViewState<ClientConfig> {
  const registry = useRegistry();
  const state = useView(clientConfigAtom);
  useViewErrorToast(state, "Couldn't load appearance settings");
  return { ...state, refetch: () => registry.refresh(storedAtom) };
}

export function clientConfigNow(
  registry: AtomRegistry.AtomRegistry,
): ClientConfig | undefined {
  const result = registry.get(clientConfigAtom);
  return AsyncResult.isSuccess(result) ? result.value : undefined;
}

export function whenClientConfigShows(
  registry: AtomRegistry.AtomRegistry,
  shows: (config: ClientConfig) => boolean,
): Promise<void> {
  return whenViewShows(registry, clientConfigAtom, shows);
}

export function clientConfigOnce(
  registry: AtomRegistry.AtomRegistry,
): Promise<ClientConfig | undefined> {
  return firstValueOf(registry, clientConfigAtom);
}

const canonical = (value: unknown): unknown =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(
        Object.entries(value)
          .toSorted(([a], [b]) => a.localeCompare(b))
          .map(([key, inner]) => [key, canonical(inner)]),
      )
    : value;
const sameValue = (a: unknown, b: unknown) =>
  JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));

// Undefined keys are cleared, back to their default.
export async function patchClientConfig(
  api: Pick<RendererApi, "clientConfig" | "run">,
  registry: AtomRegistry.AtomRegistry,
  patch: Partial<ClientConfig>,
): Promise<void> {
  const set: Record<string, unknown> = {};
  const clear: (keyof ClientConfig)[] = [];
  for (const [key, value] of Object.entries(patch) as [
    keyof ClientConfig,
    unknown,
  ][]) {
    if (value === undefined) clear.push(key);
    else set[key] = value;
  }
  registry.update(pendingAtom, (pending) => [...pending, patch]);
  // The store's owner applies a window's patches in order, so a later one
  // handed back stands over every earlier one.
  const settle = () =>
    registry.update(pendingAtom, (pending) => {
      const at = pending.indexOf(patch);
      return at === -1 ? pending : pending.slice(at + 1);
    });
  try {
    await api.run(api.clientConfig.patch({ set: set as ClientConfig, clear }));
  } catch (error) {
    settle();
    throw error;
  }
  // Held until the owner hands back a config that has it, so the window never
  // shows the old value in between.
  await whenViewShows(registry, storedAtom, (config) =>
    Object.entries(patch).every(([key, value]) =>
      value === undefined
        ? !(key in config)
        : sameValue(config[key as keyof ClientConfig], value),
    ),
  );
  settle();
}
