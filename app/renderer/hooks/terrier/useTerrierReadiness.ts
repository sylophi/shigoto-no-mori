import { useQuery } from "@tanstack/react-query";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { hostRead } from "@/lib/queryKeys";

export function useTerrierReadiness({ enabled = true } = {}) {
  return useQuery({
    ...hostRead(useHostScope(), "terrier", "readiness"),
    enabled,
    meta: { errorTitle: "Couldn't check the terrier integration" },
  });
}
