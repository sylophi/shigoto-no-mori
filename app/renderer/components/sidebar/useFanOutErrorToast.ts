// The per-project listing queries are silent so the fan-out doesn't spam
// toasts.
import { useEffect } from "react";
import { toast } from "@/lib/toast";
import { listed, pluralize } from "@shigomori/contracts/words";

export function useUnreachedDevicesToast(devices: readonly string[]): void {
  const names = listed([...new Set(devices)]);
  useEffect(() => {
    const id = "devices-fanout-error";
    if (names === "") {
      toast.dismiss(id);
      return;
    }
    toast.error(`Couldn't load the projects on ${names}`, { id });
  }, [names]);
}

export function useFanOutErrorToast(failedCount: number): void {
  useEffect(() => {
    const id = "worktrees-fanout-error";
    if (failedCount === 0) {
      toast.dismiss(id);
      return;
    }
    toast.error(
      `Couldn't load worktrees for ${pluralize(failedCount, "project")}`,
      { id },
    );
  }, [failedCount]);
}
