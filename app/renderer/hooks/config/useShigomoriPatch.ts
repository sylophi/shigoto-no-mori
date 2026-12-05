import { useMutation } from "@tanstack/react-query";
import { useHostScope } from "@/hooks/remote/useHostScope";
import type { CallInput } from "@/lib/queryKeys";

// Only the changed keys, so what the terminal or another device changed
// meanwhile stays.
export function useShigomoriPatch() {
  const { api } = useHostScope();
  return useMutation({
    mutationFn: (input: CallInput<"shigomori", "patch">) =>
      api.run(api.shigomori.patch(input)),
    meta: { errorTitle: "Couldn't save project config" },
  });
}
