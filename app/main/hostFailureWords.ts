import type { Flavor } from "@shigomori/engine/flavor";
import { cliBinaryName } from "@shared/packaging/cliDist.mts";
import type { HostFailure } from "./hostProcess";

export function hostFailureWords(
  failure: HostFailure,
  flavor: Flavor,
): { title: string; body: string } {
  if (failure.store === null) {
    return {
      title: "Shigoto no Mori can't start",
      body: `${failure.message}\n\nQuit and relaunch the app. If it keeps happening, restart your machine or reinstall.`,
    };
  }
  const title = "Shigoto no Mori can't open its data";
  if (failure.store.otherVersion) return { title, body: failure.message };
  return {
    title,
    body: `${failure.store.report}\n\nRun \`${cliBinaryName(flavor)} doctor\` in a terminal for the repairs it offers.`,
  };
}
