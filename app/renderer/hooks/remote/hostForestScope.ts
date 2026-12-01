// An api of undefined means this device has no connection: nothing is asked.
import { LINK_CALLS_IN_FLIGHT } from "@shared/remote/rpcTransport";
import type { HostApi } from "@/hooks/remote/useHostScope";

export type HostForestScope = {
  readonly deviceId: string;
  readonly api: HostApi | undefined;
};

// The link queues calls past LINK_CALLS_IN_FLIGHT in order, so a burst of
// per-project reads (four a project, or every repo when terrier is on) would
// put the page's own calls behind hundreds. A third of the link is left to
// these.
const FOREST_READS_PER_DEVICE = LINK_CALLS_IN_FLIGHT / 3;

const forestQueues = new Map<
  string,
  { active: number; waiting: (() => void)[] }
>();

export async function forestRead<A>(
  deviceId: string,
  read: () => Promise<A>,
): Promise<A> {
  let queue = forestQueues.get(deviceId);
  if (queue === undefined) {
    queue = { active: 0, waiting: [] };
    forestQueues.set(deviceId, queue);
  }
  if (queue.active >= FOREST_READS_PER_DEVICE) {
    await new Promise<void>((resolve) => queue.waiting.push(resolve));
  } else {
    queue.active += 1;
  }
  try {
    return await read();
  } finally {
    const next = queue.waiting.shift();
    if (next === undefined) queue.active -= 1;
    else next();
  }
}

// Without a combine, useQueries hands back fresh objects every render. Going
// through one keeps identity when nothing changed.
export function combineFanOut<T>(
  results: readonly {
    data: T | undefined;
    error: Error | null;
    isLoading: boolean;
    isPending: boolean;
  }[],
) {
  return results.map((result) => ({
    data: result.data,
    error: result.error,
    isLoading: result.isLoading,
    isPending: result.isPending,
  }));
}
