import { worktreesContract } from "@shigomori/contracts/modules/worktrees";
import type { HandlerContext } from "@shared/ipc/transport";

export function worktreeNotifiers(ctx: HandlerContext) {
  return {
    notifyPhase: ctx.notifier(worktreesContract, "lifecyclePhase"),
    notifyCarryOverComplete: ctx.notifier(
      worktreesContract,
      "carryOverComplete",
    ),
  };
}
