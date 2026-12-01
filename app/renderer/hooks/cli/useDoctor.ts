import { useEffect, useState } from "react";
import {
  useIsMutating,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import type { DoctorReport } from "@shigomori/contracts/modules/cli";
import { type HostApi, useHostScope } from "@/hooks/remote/useHostScope";
import { invalidateHostDevice, type QueryKeyRegistry } from "@/lib/queryKeys";

// The first check waits a minute, since the boot has enough to do.
const WATCH_INTERVAL_MS = 24 * 60 * 60 * 1000;
const WATCH_FIRST_DELAY_MS = 60_000;

// The dialog says errors, and a background run's failure is no news.
function doctorQuery(api: HostApi, keys: QueryKeyRegistry) {
  return {
    queryKey: keys.doctor(),
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      api.run(api.cli.doctor(), { signal }),
    meta: { silentError: true },
  };
}

// A full check spawns git and gh on the host, so it runs only when asked
// (`run`). Not while a repair runs, whose report lands in the cache.
export function useDoctorReport({ run }: { run: boolean }) {
  const { api, keys } = useHostScope();
  const repairing = useDoctorRepairing();
  return useQuery<DoctorReport>({
    ...doctorQuery(api, keys),
    enabled: run && !repairing,
    staleTime: Number.POSITIVE_INFINITY,
    refetchOnMount: "always",
  });
}

// A hostless client has no machine of its own to check, and a peer's check
// runs in that peer's own app.
export function useDoctorWatch(): void {
  const { api, keys, hasHost } = useHostScope();
  const repairing = useDoctorRepairing();
  const [started, setStarted] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(
      () => setStarted(true),
      WATCH_FIRST_DELAY_MS,
    );
    return () => window.clearTimeout(timer);
  }, []);
  useQuery<DoctorReport>({
    ...doctorQuery(api, keys),
    enabled: hasHost && started && !repairing,
    staleTime: WATCH_INTERVAL_MS,
    refetchInterval: WATCH_INTERVAL_MS,
  });
}

// Keyed, so a dialog reopened while one runs neither re-reads nor repairs
// again.
export function useDoctorRepair() {
  const { api, keys, deviceId, remote } = useHostScope();
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: keys.doctor(),
    mutationFn: () => api.run(api.cli.doctorFix()),
    onSuccess: (report) => {
      queryClient.setQueryData(keys.doctor(), report);
      // A peer's own change ping covers a remote scope.
      if (!remote) invalidateHostDevice(queryClient, deviceId);
    },
    meta: { silentError: true },
  });
}

export function useDoctorRepairing(): boolean {
  const { keys } = useHostScope();
  return useIsMutating({ mutationKey: keys.doctor() }) > 0;
}
