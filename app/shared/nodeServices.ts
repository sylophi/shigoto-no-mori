import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { canonicalPlatform } from "@shigomori/engine/canonicalPlatform";
import * as Layer from "effect/Layer";

export const layer = canonicalPlatform(
  Layer.mergeAll(
    NodeServices.layer,
    NodeCrypto.layerSecureRandom,
    NodeCrypto.layerDigest,
  ),
);
