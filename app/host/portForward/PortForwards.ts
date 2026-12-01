import * as Context from "effect/Context";
import * as Layer from "effect/Layer";
import { makePortForwardEngine, type PortForwardEngine } from "./engine";

export class PortForwards extends Context.Service<
  PortForwards,
  PortForwardEngine
>()("sm/host/PortForwards") {}

export const layer = Layer.effect(PortForwards, makePortForwardEngine);
