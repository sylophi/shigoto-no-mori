import { useQuery } from "@tanstack/react-query";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { hostRead } from "@/lib/queryKeys";

export function usePortPoolInstalled() {
  return useQuery({
    ...hostRead(useHostScope(), "portPool", "isInstalled"),
    meta: { errorTitle: "Couldn't check if port-pool is installed" },
  });
}
