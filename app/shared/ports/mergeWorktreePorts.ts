// A custom entry on a number port-pool also allocated is shadowed by the
// pool row: the number is the identity a forward keys on.
import type { CustomPort, WorktreePort } from "@shigomori/contracts/schemas";

export type PoolPort = { name: string; port: number };
type UnprobedWorktreePort = Omit<WorktreePort, "listening">;

export function mergeWorktreePorts(
  pool: readonly PoolPort[],
  custom: readonly CustomPort[],
): UnprobedWorktreePort[] {
  const seen = new Set<number>();
  const entries: UnprobedWorktreePort[] = [];
  for (const { name, port } of pool) {
    if (seen.has(port)) continue;
    seen.add(port);
    entries.push({ port, label: name, source: "pool" });
  }
  for (const { port, label } of custom) {
    if (seen.has(port)) continue;
    seen.add(port);
    entries.push({ port, label, source: "custom" });
  }
  return entries;
}
