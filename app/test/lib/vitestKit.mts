import { onTestFinished } from "vitest";
import type { Track } from "./checkKit.mts";

export const trackTest: Track = (fn) => {
  onTestFinished(async () => {
    try {
      await fn();
    } catch {
      // One failing teardown must not strand the rest.
    }
  });
  return fn;
};
