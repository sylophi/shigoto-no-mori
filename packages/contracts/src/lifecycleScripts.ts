import * as Predicate from "effect/Predicate";
import type { LifecycleSlot } from "./schemas/scripts.ts";

export const shellQuote = (text: string) =>
  `'${text.replaceAll("'", `'\\''`)}'`;

export const scriptOf = (
  settings: Readonly<Record<string, unknown>> | null | undefined,
  key: "setup" | "teardown",
) => {
  const scripts = settings?.["scripts"];
  const value = Predicate.isObject(scripts) ? scripts[key] : undefined;
  return typeof value === "string" ? value.trim() : "";
};

export const lifecycleCommand = (
  slot: LifecycleSlot,
  settings: Readonly<Record<string, unknown>> | null | undefined,
  path: string,
) =>
  slot.kind === "portPool"
    ? `port-pool ${slot.phase} ${shellQuote(path)}`
    : scriptOf(settings, slot.kind);
