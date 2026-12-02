import { useQuery } from "@tanstack/react-query";
import { useHostScope } from "@/hooks/remote/useHostScope";
import { hostRead } from "@/lib/queryKeys";

export function useFsListDirectory(path: string, enabled = true) {
  return useQuery({
    ...hostRead(useHostScope(), "fs", "listDirectory", { path }),
    enabled,
    meta: { errorTitle: "Couldn't read folder" },
  });
}
