import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { QueryKey } from "@tanstack/react-query";

interface PreferenceContext<T> {
  previous?: T;
}

// cancelQueries stops an in-flight read clobbering the optimistic value, and
// works without being awaited. onMutate stays synchronous so the value is in
// the cache when mutate() returns: dnd-kit measures a dropped item right
// after onDragEnd, and a later value makes the drop animate back first.
export function useOptimisticPreference<T>(
  queryKey: QueryKey,
  write: (value: T) => Promise<void>,
  errorTitle: string,
) {
  const queryClient = useQueryClient();
  return useMutation<void, Error, T, PreferenceContext<T>>({
    mutationFn: write,
    onMutate: (value) => {
      void queryClient.cancelQueries({ queryKey });
      const previous = queryClient.getQueryData<T>(queryKey);
      queryClient.setQueryData(queryKey, value);
      return { previous };
    },
    onError: (_err, _value, ctx) => {
      if (ctx?.previous !== undefined) {
        queryClient.setQueryData(queryKey, ctx.previous);
      }
    },
    // The host's answer wins: a rollback may restore a value a later write
    // moved past, and a merged write (the scripts order) isn't what it stores.
    onSettled: () => queryClient.invalidateQueries({ queryKey }),
    meta: { errorTitle },
  });
}
