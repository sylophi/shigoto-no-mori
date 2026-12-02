import { useQuery } from "@tanstack/react-query";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { hostRead } from "@/lib/queryKeys";

export function useGithubCliReadiness() {
  return useQuery({
    ...hostRead(useHostScope(), "githubCli", "readiness"),
    meta: { errorTitle: "Couldn't check GitHub CLI status" },
  });
}
