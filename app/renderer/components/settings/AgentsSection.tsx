import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { useRuntimeInfo } from "@/hooks/system/useRuntimeInfo";
import { gatedHostReadMeta } from "@/lib/queryClientOptions";
import { hostRead } from "@/lib/queryKeys";
import type { AgentHarnessStatus } from "@shigomori/contracts/schemas";
import { AgentsSectionView } from "@shigomori/ui/views/settings/AgentsSectionView.tsx";
import { PeerReadError, peerStaleTime } from "./peerReads";

export function AgentsSection() {
  const scope = useHostScope();
  const { api, remote } = scope;
  const queryClient = useQueryClient();
  const read = hostRead(scope, "agents", "status");
  const { data: harnesses, error } = useQuery({
    ...read,
    staleTime: peerStaleTime(remote),
    meta: gatedHostReadMeta(remote, "Couldn't check the agent hooks"),
  });
  const applyStatus = (next: readonly AgentHarnessStatus[]) => {
    queryClient.setQueryData(read.queryKey, next);
  };
  const setHooks = useMutation({
    mutationFn: (input: { harness: string; install: boolean }) =>
      api.run(api.agents.setHooks(input)),
    onSuccess: applyStatus,
    meta: { errorTitle: "Couldn't change the hooks" },
  });
  const { data: runtime } = useRuntimeInfo();
  const home = runtime?.homedir ?? null;
  if (!harnesses) {
    return (
      <PeerReadError
        error={error}
        what="the agent hooks"
        heading="Coding agents"
      />
    );
  }

  return (
    <AgentsSectionView
      harnesses={harnesses}
      home={home}
      busy={setHooks.isPending}
      onSetHooks={(harness, install) => setHooks.mutate({ harness, install })}
    />
  );
}
