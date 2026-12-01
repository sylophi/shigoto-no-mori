import {
  type MirrorEvent,
  MirrorEventSchema,
} from "@shigomori/contracts/modules/mirror";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { keyedJsonStore } from "./MirrorAgreements.ts";

export class MirrorHistory extends Context.Service<
  MirrorHistory,
  {
    // A thread this build can't read is left out.
    readonly load: Effect.Effect<Record<string, ReadonlyArray<MirrorEvent>>>;
    readonly save: (
      threads: Record<string, ReadonlyArray<MirrorEvent>>,
    ) => Effect.Effect<void>;
  }
>()("sm/engine/MirrorHistory") {}

export const layer = Layer.effect(
  MirrorHistory,
  keyedJsonStore(
    "mirror_history",
    { key: "worktree_id", value: "events" },
    Schema.Array(MirrorEventSchema),
    "MirrorHistory",
  ),
);
