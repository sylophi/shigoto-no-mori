import * as Effect from "effect/Effect";
import type { MirrorServing } from "@shigomori/contracts/modules/mirror";
import type { Changes } from "./listing";
import { countedHolds } from "./marks";

export const makeStreams = ({ changes }: { readonly changes: Changes }) =>
  Effect.sync(() => {
    const serving = new Map<string, MirrorServing>();
    const stops = new Map<string, () => void>();
    const transfers = new Set<string>();

    // Ends and blocks incoming peer streams during local deletes, since we
    // cannot pause the peer's session.
    const held = countedHolds();

    const holdServing = (worktreeIds: readonly string[]): (() => void) => {
      const release = held.hold(worktreeIds);
      for (const [key, entry] of serving) {
        if (worktreeIds.includes(entry.worktreeId)) stops.get(key)?.();
      }
      return release;
    };

    const listServing = (): MirrorServing[] => [...serving.values()];

    const mirrorStreamInto = (worktreeId: string): MirrorServing | undefined =>
      [...serving].find(
        ([key, entry]) =>
          entry.worktreeId === worktreeId && !transfers.has(key),
      )?.[1];

    const noteServing = (
      key: string,
      entry: MirrorServing,
      stop: () => void,
      transfer = false,
    ): void => {
      stops.set(key, stop);
      serving.set(key, entry);
      if (transfer) transfers.add(key);
      changes.changed();
    };

    const forgetServing = (key: string): void => {
      stops.delete(key);
      transfers.delete(key);
      if (serving.delete(key)) changes.changed();
    };

    return {
      holdServing,
      servingHeld: held.has,
      listServing,
      mirrorStreamInto,
      noteServing,
      forgetServing,
    };
  });

export type Streams = Effect.Success<ReturnType<typeof makeStreams>>;
