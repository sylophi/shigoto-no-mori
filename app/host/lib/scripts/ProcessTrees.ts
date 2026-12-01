import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { byFamily } from "@shigomori/engine/platform";
import { makeConsoles } from "./processTrees/consoles";
import { makeSignals } from "./processTrees/signals";
import type { Stop, Tree } from "./processTrees/tree";

export { exitedWithin } from "./processTrees/tree";

export class ProcessTrees extends Context.Service<
  ProcessTrees,
  {
    // True once the tree has gone. One that outlives its end is logged and
    // given up on.
    readonly stop: (tree: Tree, stop: Stop) => Effect.Effect<boolean>;
    // The update-install quit can't wait.
    readonly stopNow: (tree: Tree) => Effect.Effect<void>;
    readonly release: (tree: Tree) => Effect.Effect<void>;
  }
>()("sm/host/ProcessTrees") {}

export const layer = (nativefs: string) =>
  Layer.effect(
    ProcessTrees,
    Effect.map(
      byFamily({ posix: makeSignals, windows: makeConsoles(nativefs) }),
      ProcessTrees.of,
    ),
  );
