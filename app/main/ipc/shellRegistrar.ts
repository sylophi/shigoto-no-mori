import * as Effect from "effect/Effect";
import * as PubSub from "effect/PubSub";
import { createServed } from "@shared/ipc/served";
import type { Push, ShellRegistrar } from "./ShellLink";

export function createShellRegistrar(): ShellRegistrar {
  return {
    ...createServed(),
    pushes: Effect.runSync(PubSub.unbounded<Push>()),
  };
}
