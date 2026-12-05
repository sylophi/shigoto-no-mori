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
import { worktreeViewGeneration } from "@/hooks/worktrees/useWorktrees";
import { onWindowFocus } from "@/lib/focus";
import { hostViewAtom } from "@/lib/runtime/atoms";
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

export function hostView<M extends HostModule, K extends ViewKeys<M>>(
  deviceId: string,
  module: M,
  view: K,
  input: ViewInput<M, K>,
) {
  const worktreeId = (input as { worktreeId?: string } | undefined)?.worktreeId;
  return viewAtoms(
    JSON.stringify({
      deviceId,
      module: nameOf(module),
      view,
      input,
      generation:
        worktreeId === undefined
          ? 0
          : worktreeViewGeneration(deviceId, worktreeId),
    }),
  ) as Atom.Atom<AsyncResult.AsyncResult<ViewValue<M, K>, unknown>>;
}

// The scope's device's view, with `null` for one not asked.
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
  const state = useView(atom);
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
