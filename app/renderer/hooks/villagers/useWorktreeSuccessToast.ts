import { useQueryClient } from "@tanstack/react-query";
import type { ExternalToast } from "sonner";
import type { Worktree } from "@shigomori/contracts/schemas";
import { toastVillagerSuccess } from "@/components/villagers/toasts";
import { useApi } from "@/lib/runtime/pageApi";
import { speakersFor } from "@/lib/villagers/speakers";

// Waits only for the reads that find the speaker, usually cached, and shows
// plain if they fail.
export function useWorktreeSuccessToast() {
  const api = useApi();
  const queryClient = useQueryClient();
  return (
    worktree: Pick<Worktree, "id" | "name">,
    message: string,
    options?: ExternalToast,
  ): void => {
    void speakersFor(api, queryClient, [worktree]).then((speakers) =>
      toastVillagerSuccess(speakers.get(worktree.id), message, options),
    );
  };
}
