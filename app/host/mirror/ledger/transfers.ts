import * as Effect from "effect/Effect";
import { randomUUID } from "node:crypto";
import { type MirrorSessionRaw, transferTokenOf } from "../registry";

export type TransferTarget = {
  readonly deviceId: string;
  readonly worktreeId: string;
  readonly transfer: "in" | "out";
};

export const makeTransfers = Effect.sync(() => {
  // Register token before daemon.create so early snapshots never treat an
  // active transfer as orphaned.
  const liveTransfers = new Map<string, TransferTarget>();

  const beginTransfer = (target: TransferTarget): string => {
    const token = randomUUID();
    liveTransfers.set(token, target);
    return token;
  };

  const transferInto = (
    deviceId: string,
    worktreeId: string,
  ): "in" | "out" | undefined => {
    for (const target of liveTransfers.values()) {
      if (target.deviceId === deviceId && target.worktreeId === worktreeId) {
        return target.transfer;
      }
    }
    return undefined;
  };

  const endTransfer = (token: string): void => {
    liveTransfers.delete(token);
  };

  const isOrphanedTransfer = (raw: MirrorSessionRaw): boolean => {
    const token = transferTokenOf(raw.labels);
    return token !== null && !liveTransfers.has(token);
  };

  return { beginTransfer, transferInto, endTransfer, isOrphanedTransfer };
});
