// Minted with the store on first use, never derived from the machine.
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Registry from "@shigomori/engine/Registry";

export class DeviceId extends Context.Service<
  DeviceId,
  { readonly id: string }
>()("sm/host/DeviceId") {}

export const layer = Layer.effect(
  DeviceId,
  Effect.flatMap(Registry.Registry, (registry) =>
    Effect.map(registry.deviceId, (id) => DeviceId.of({ id })),
  ),
);

export const current = Effect.map(DeviceId, (it) => it.id);
