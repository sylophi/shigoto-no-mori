// A request is named by its call: ["host", deviceId, module, call, input] for
// one a host answers, ["shell", module, call, input] for one this window's own
// shell does. A shorter key matches every request under it, and an input with
// fewer fields every request whose input holds them.
import {
  type QueryClient,
  queryOptions,
  type SkipToken,
  skipToken,
} from "@tanstack/react-query";
import type * as Effect from "effect/Effect";
import { refreshQueries } from "@/lib/askAgain";
import type {
  ClientApi,
  HostApi,
  HostCalls,
  ShellCalls,
} from "@/lib/runtime/Api";

const HOST = "host";
const SHELL = "shell";

type Args<F> = F extends (...args: infer I) => unknown ? I : never;
type Answer<F> = F extends (...args: never[]) => Effect.Effect<infer A, unknown>
  ? A
  : never;
type Named<Calls, M extends keyof Calls> = keyof Calls[M] & string;

// What a call takes, as its contract declares it.
export type CallInput<
  M extends keyof HostCalls,
  C extends keyof HostCalls[M],
> = Args<HostCalls[M][C]>[0];

type KeyRest<Calls, M extends keyof Calls, C extends keyof Calls[M]> =
  | []
  | [call: C]
  | [
      call: C,
      input: Partial<NonNullable<Args<Calls[M][C]>[0]>> | null,
      ...since: readonly unknown[],
    ];

export function hostKey<
  M extends keyof HostCalls & string,
  C extends Named<HostCalls, M>,
>(deviceId: string, module: M, ...rest: KeyRest<HostCalls, M, C>) {
  return [HOST, deviceId, module, ...rest] as const;
}

export function shellKey<
  M extends keyof ShellCalls & string,
  C extends Named<ShellCalls, M>,
>(module: M, ...rest: KeyRest<ShellCalls, M, C>) {
  return [SHELL, module, ...rest] as const;
}

type Call<A> = (...input: readonly unknown[]) => Effect.Effect<A, unknown>;

function read<A>(
  queryKey: readonly unknown[],
  api: Pick<HostApi, "query">,
  call: Call<A>,
  input: readonly unknown[],
) {
  const skipped = input[0] === skipToken;
  return queryOptions<A, Error, A, readonly unknown[]>({
    queryKey: [...queryKey, ...(skipped ? [null] : input)],
    queryFn: skipped ? skipToken : api.query(call(...input)),
  });
}

export type ReadScope = { readonly deviceId: string; readonly api: HostApi };

// The request and its key from one naming of the call. With `skipToken` for
// its input the request waits, keyed apart from any that was asked.
export function hostRead<
  M extends keyof HostCalls & string,
  C extends Named<HostCalls, M>,
>(
  { deviceId, api }: ReadScope,
  module: M,
  call: C,
  ...input: Args<HostCalls[M][C]> | [SkipToken]
) {
  return read(
    hostKey(deviceId, module, call),
    api,
    api[module][call] as Call<Answer<HostCalls[M][C]>>,
    input,
  );
}

export function shellRead<
  M extends keyof ShellCalls & string,
  C extends Named<ShellCalls, M>,
>(
  api: ClientApi,
  module: M,
  call: C,
  ...input: Args<ShellCalls[M][C]> | [SkipToken]
) {
  return read(
    shellKey(module, call),
    api,
    api[module][call] as Call<Answer<ShellCalls[M][C]>>,
    input,
  );
}

type Keyed = { readonly queryKey: readonly unknown[] };

export function hostKeyDeviceId(queryKey: readonly unknown[]): unknown {
  return queryKey[0] === HOST ? queryKey[1] : undefined;
}

const fieldOf = (queryKey: readonly unknown[], field: string): unknown => {
  const input = queryKey[4];
  return typeof input === "object" && input !== null
    ? (input as Record<string, unknown>)[field]
    : undefined;
};

const onDevice = (deviceId: string, { queryKey }: Keyed) =>
  queryKey[0] === HOST && queryKey[1] === deviceId;

// Device-scoped because worktree ids are path hashes that can collide across
// machines. A mirror's history names its worktree `localWorktreeId`.
export function worktreeReadsOn(
  deviceId: string,
  worktreeId: string,
): (query: Keyed) => boolean {
  return (query) =>
    onDevice(deviceId, query) &&
    (fieldOf(query.queryKey, "worktreeId") === worktreeId ||
      fieldOf(query.queryKey, "localWorktreeId") === worktreeId);
}

export function projectReadsOn(
  deviceId: string,
  projectId: string,
): (query: Keyed) => boolean {
  return (query) =>
    onDevice(deviceId, query) &&
    fieldOf(query.queryKey, "projectId") === projectId;
}

// Modules skipped on git/disk external-change pings: unrelated to git state,
// expensive to refetch (hygiene, the doctor in cli, githubCli), or
// self-polled (a mirror's history).
const externalChangeExempt = new Set<unknown>([
  "agents",
  "cli",
  "fs",
  "githubCli",
  "hygiene",
  "mirror",
  "runtime",
] satisfies (keyof HostCalls)[]);

const externalChangeAllows = ({ queryKey }: Keyed) =>
  !externalChangeExempt.has(queryKey[2]);

export function invalidateHostDevice(
  queryClient: QueryClient,
  deviceId: string,
): void {
  refreshQueries(queryClient, {
    predicate: (query) =>
      onDevice(deviceId, query) && externalChangeAllows(query),
  });
}

export function invalidateHostProject(
  queryClient: QueryClient,
  deviceId: string,
  projectId: string,
): void {
  const ofProject = projectReadsOn(deviceId, projectId);
  refreshQueries(queryClient, {
    predicate: (query) => ofProject(query) && externalChangeAllows(query),
  });
}

// No module exemptions: exempt queries also failed while disconnected.
export function invalidateDeviceSession(
  queryClient: QueryClient,
  deviceId: string,
): void {
  // Uses invalidateQueries over refreshQueries to restart queries stuck in
  // retry backoff.
  void queryClient.invalidateQueries({
    predicate: (query) => onDevice(deviceId, query),
  });
}

export function removeDeviceCache(
  queryClient: QueryClient,
  deviceId: string,
): void {
  queryClient.removeQueries({
    predicate: (query) => onDevice(deviceId, query),
  });
}
