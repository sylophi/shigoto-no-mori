// A host's view as an atom, named by its call as `hostRead` names a request:
// one for each device and input.
import {
  allContractModules,
  type AllContractModule,
} from "@shigomori/contracts/allModules";
import { nameOf } from "@shigomori/contracts/contract";
import type {
  HostModulesOf,
  ViewInput,
  ViewKeys,
  ViewValue,
} from "@shigomori/contracts/types";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useEffect } from "react";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { onWindowFocus } from "@/lib/focus";
import { hostViewAtom, shown } from "@/lib/runtime/atoms";
import {
  type LiveViewState,
  useRegistry,
  useView,
  useViewErrorToast,
} from "@/lib/runtime/viewHooks";

type HostModule = HostModulesOf<AllContractModule>;

const modules = new Map(
  allContractModules.map((module) => [nameOf(module), module]),
);

const viewAtoms = Atom.family((key: string) => {
  const { deviceId, module, view, input } = JSON.parse(key) as {
    deviceId: string;
    module: string;
    view: string;
    input: unknown;
  };
  return hostViewAtom({
    deviceId,
    view: (api) =>
      api.view(modules.get(module) as never, view as never, input as never),
    // Short idle TTL so switching back to a file is instant without keeping
    // reviewed files open.
    ...(view === "watchFileDiff" || view === "watchFileHunks"
      ? { idle: "5 seconds" }
      : {}),
  });
});

// Bumped when a worktree or a project goes, so one that comes back under the
// same id (a path's hash) does not find the views the old one left.
const generations = new Map<string, number>();

const generationOf = (deviceId: string, id: string | undefined) =>
  generations.get(`${deviceId}\n${id}`) ?? 0;

export function forgetViews(deviceId: string, id: string): void {
  generations.set(`${deviceId}\n${id}`, generationOf(deviceId, id) + 1);
}

export function hostView<M extends HostModule, K extends ViewKeys<M>>(
  deviceId: string,
  module: M,
  view: K,
  input: ViewInput<M, K>,
) {
  const named = input as
    | { projectId?: string; worktreeId?: string }
    | undefined;
  return viewAtoms(
    JSON.stringify({
      deviceId,
      module: nameOf(module),
      view,
      input,
      generation: [
        generationOf(deviceId, named?.projectId),
        generationOf(deviceId, named?.worktreeId),
      ],
    }),
  ) as Atom.Atom<AsyncResult.AsyncResult<ViewValue<M, K>, unknown>>;
}

// The scope's device's view as this window shows it, with `null` for one not
// asked.
export function useHostView<M extends HostModule, K extends ViewKeys<M>>(
  module: M,
  view: K,
  input: ViewInput<M, K> | null,
  failed: string,
): LiveViewState<ViewValue<M, K>> {
  const { deviceId, hasHost } = useHostScope();
  const registry = useRegistry();
  const atom =
    hasHost && input !== null ? hostView(deviceId, module, view, input) : null;
  const state = useView(atom === null ? null : shown(atom));
  useViewErrorToast(state, failed);
  // Retry failed views on window focus.
  const ended = state.error !== null;
  useEffect(
    () =>
      ended && atom !== null
        ? onWindowFocus((focused) => {
            // Guard before registry.get because hide can fire after registry
            // disposal.
            if (!focused) return;
            const result = registry.get(atom);
            if (AsyncResult.isFailure(result) && !result.waiting) {
              registry.refresh(atom);
            }
          })
        : undefined,
    [ended, atom, registry],
  );
  return state;
}
