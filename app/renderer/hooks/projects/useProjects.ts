import { useAtomSet } from "@effect/atom-react";
import {
  useIsMutating,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { projectsContract } from "@shigomori/contracts/modules/projects";
import type {
  AddProjectPayload,
  CloneProjectPayload,
  CreateProjectPayload,
  Project,
  ReorderProjectsPayload,
} from "@shigomori/contracts/schemas";
import * as Effect from "effect/Effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { reorderProjects } from "@shared/reorder";
import { worktreeQueriesOn } from "@/lib/queryKeys";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { useAbortableMutation } from "@/lib/cancellable";
import { noteProjects } from "@/lib/viewFeed";
import {
  clientAtoms,
  deviceApi,
  hostViewAtom,
  localDeviceIdAtom,
  optimisticView,
} from "@/lib/runtime/atoms";
import {
  type LiveViewState,
  useRegistry,
  useView,
  useViewErrorToast,
  whenViewShows,
} from "@/lib/runtime/viewHooks";
import { useApi } from "@/lib/runtime/pageApi";

export const projectsAtom = Atom.family((deviceId: string) =>
  hostViewAtom({
    deviceId,
    view: (api) => api.view(projectsContract, "watch", undefined),
    onValue: (list) => noteProjects(deviceId, list),
    onStop: () => noteProjects(deviceId, null),
  }),
);

const shownProjectsAtom = Atom.family((deviceId: string) =>
  optimisticView(projectsAtom(deviceId)),
);

export function useDeviceProjects(
  deviceId: string,
  enabled = true,
): LiveViewState<readonly Project[]> {
  return useView(
    enabled && deviceId !== "" ? shownProjectsAtom(deviceId) : null,
  );
}

export function useProjects(): LiveViewState<readonly Project[]> {
  const { deviceId, hasHost } = useHostScope();
  const state = useDeviceProjects(deviceId, hasHost);
  useViewErrorToast(
    deviceId === useApi().deviceId ? state : { error: null },
    "Couldn't load projects",
  );
  return state;
}

// Callers navigate immediately after add/clone/create, and routes show "not
// found" until the streamed list includes the project.
function useWhenListed() {
  const registry = useRegistry();
  const { deviceId } = useHostScope();
  return (project: Project) =>
    whenViewShows(registry, projectsAtom(deviceId), (list) =>
      list.some((p) => p.id === project.id),
    ).then(() => project);
}

export function useAddProject() {
  const { api } = useHostScope();
  const whenListed = useWhenListed();
  return useMutation<Project, Error, AddProjectPayload>({
    mutationFn: (input) => api.run(api.projects.add(input)).then(whenListed),
    meta: { errorTitle: "Couldn't add project" },
  });
}

export function useCloneProject() {
  const { api } = useHostScope();
  const whenListed = useWhenListed();
  return useAbortableMutation<Project, CloneProjectPayload>({
    mutationFn: (input, signal) =>
      api.run(api.projects.clone(input), { signal }).then(whenListed),
    meta: { errorTitle: "Couldn't clone the repository" },
  });
}

export function useCreateProject() {
  const { api } = useHostScope();
  const whenListed = useWhenListed();
  return useMutation<Project, Error, CreateProjectPayload>({
    mutationFn: (input) => api.run(api.projects.create(input)).then(whenListed),
    meta: { errorTitle: "Couldn't create the repository" },
  });
}

export function useRemoveProject(deleteFiles = false) {
  const queryClient = useQueryClient();
  const router = useRouter();
  const { api, deviceId } = useHostScope();
  return useMutation<void, Error, string>({
    mutationFn: (id) =>
      api.run(
        deleteFiles ? api.projects.delete({ id }) : api.projects.remove({ id }),
      ),
    onMutate: async (id) => {
      // Cancel in-flight fetches so they do not reject with "Unknown project"
      // and toast.
      await queryClient.cancelQueries({
        predicate: worktreeQueriesOn(deviceId, id),
      });
    },
    onSuccess: async (_data, id) => {
      // Leave routes under this project before touching the cache so mounted
      // queries do not refetch it.
      const { pathname } = router.state.location;
      if (pathname.startsWith(`/devices/${deviceId}/projects/${id}`)) {
        await router.navigate({ to: "/" });
      }
      // Only remove inactive queries so any mid-unmount observer does not
      // trigger a refetch.
      queryClient.removeQueries({
        type: "inactive",
        predicate: worktreeQueriesOn(deviceId, id),
      });
    },
    meta: {
      errorTitle: deleteFiles
        ? "Couldn't delete project"
        : "Couldn't unregister project",
    },
  });
}

export function useRelocateProject(id: string) {
  const queryClient = useQueryClient();
  const { api, deviceId } = useHostScope();
  return useMutation<Project, Error, string>({
    mutationKey: relocateProjectKey(deviceId, id),
    mutationFn: (path) => api.run(api.projects.relocate({ id, path })),
    onSuccess: () =>
      queryClient.invalidateQueries({
        predicate: worktreeQueriesOn(deviceId, id),
      }),
    meta: { errorTitle: "Couldn't locate the project" },
  });
}

export function useRelocatingProject(deviceId: string, id: string): boolean {
  return useIsMutating({ mutationKey: relocateProjectKey(deviceId, id) }) > 0;
}

const relocateProjectKey = (deviceId: string, id: string) =>
  ["relocateProject", deviceId, id] as const;

const reorderProjectsAtom = Atom.family((deviceId: string) =>
  Atom.optimisticFn(shownProjectsAtom(deviceId), {
    reducer: (
      current: AsyncResult.AsyncResult<readonly Project[], unknown>,
      { draggedId, targetId, position }: ReorderProjectsPayload,
    ) =>
      AsyncResult.map(current, (list) =>
        reorderProjects(list, draggedId, targetId, position),
      ),
    fn: clientAtoms.fn((input: ReorderProjectsPayload, get) =>
      Effect.flatMap(deviceApi(deviceId, get(localDeviceIdAtom)), (api) =>
        api.projects.reorder(input),
      ),
    ),
  }),
);

export function useReorderProjects() {
  const { deviceId } = useHostScope();
  // Must apply synchronously so dnd-kit measures the reordered rect right after
  // onDragEnd.
  const reorder = useAtomSet(reorderProjectsAtom(deviceId), {
    mode: "promise",
  });
  return useMutation<void, Error, ReorderProjectsPayload>({
    mutationFn: async (input) => {
      await reorder(input);
    },
    meta: { errorTitle: "Couldn't reorder projects" },
  });
}
