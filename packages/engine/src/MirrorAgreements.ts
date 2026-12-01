import { GitStateCoreSchema } from "@shigomori/contracts/modules/mirror";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { keyedJsonStore } from "./keyedJsonStore.ts";

export type GitStateCore = typeof GitStateCoreSchema.Type;

// So a restart resumes the follow rule rather than falling back to ancestry.
export class MirrorAgreements extends Context.Service<
  MirrorAgreements,
  {
    // By session id.
    readonly load: Effect.Effect<Record<string, GitStateCore>>;
    readonly save: (
      agreed: Record<string, GitStateCore>,
    ) => Effect.Effect<void>;
  }
>()("sm/engine/MirrorAgreements") {}

export const layer = Layer.effect(
  MirrorAgreements,
  keyedJsonStore(
    "mirror_agreements",
    { key: "session", value: "state" },
    GitStateCoreSchema,
    "MirrorAgreements",
  ),
);
