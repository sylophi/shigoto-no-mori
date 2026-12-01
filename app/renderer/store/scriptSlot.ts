import type { ScriptRunSlot } from "@shigomori/contracts/schemas";
import { assertNever } from "@shigomori/ui/lib/utils.ts";

export type ScriptSlot = ScriptRunSlot;

export type ScriptKey = string;

export function scriptKey(
  projectId: string,
  worktreeId: string,
  slot: ScriptSlot,
): ScriptKey {
  if (slot.kind === "package") {
    return `${projectId} ${worktreeId} pkg ${slot.name}`;
  }
  if (slot.kind === "portPool") {
    return `${projectId} ${worktreeId} portPool ${slot.phase}`;
  }
  return `${projectId} ${worktreeId} ${slot.kind}`;
}

// The `pkg.` prefix keeps script names with slashes and dots intact
// through routing.
export function slotToParam(slot: ScriptSlot): string {
  if (slot.kind === "package") {
    return `pkg.${encodeURIComponent(slot.name)}`;
  }
  if (slot.kind === "portPool") {
    return `port-pool.${slot.phase}`;
  }
  return slot.kind;
}

export function paramToSlot(param: string): ScriptSlot | null {
  if (param === "setup") return { kind: "setup" };
  if (param === "teardown") return { kind: "teardown" };
  if (param === "port-pool.provision") {
    return { kind: "portPool", phase: "provision" };
  }
  if (param === "port-pool.release") {
    return { kind: "portPool", phase: "release" };
  }
  if (param.startsWith("pkg.")) {
    try {
      return { kind: "package", name: decodeURIComponent(param.slice(4)) };
    } catch {
      return null;
    }
  }
  return null;
}

export function slotLabel(slot: ScriptSlot): string {
  switch (slot.kind) {
    case "setup":
      return "Setup";
    case "teardown":
      return "Teardown";
    case "portPool":
      return slot.phase === "provision"
        ? "Port-pool provision"
        : "Port-pool release";
    case "package":
      return slot.name;
    default:
      return assertNever(slot);
  }
}

const BUSIEST_FIRST = ["teardown", "setup", "package"] as const;

export function activityKindOf(
  slot: ScriptSlot,
): (typeof BUSIEST_FIRST)[number] {
  if (slot.kind === "teardown") return "teardown";
  if (slot.kind === "portPool") {
    return slot.phase === "release" ? "teardown" : "setup";
  }
  return slot.kind === "setup" ? "setup" : "package";
}

export function busiest(slots: readonly ScriptSlot[]) {
  const kinds = new Set(slots.map(activityKindOf));
  return BUSIEST_FIRST.find((kind) => kinds.has(kind)) ?? null;
}
