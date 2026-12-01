import { NUKE_EXIT, NUKE_SWITCH } from "@shigomori/engine/footprint";
import { nukeHost } from "@host/ipc/modules/runtime";
import * as Graph from "@host/process/graph";
import { quit } from "@host/process/run";
import type { HostFacts } from "@shared/hostFacts";
import { log } from "@shared/log";
import { nukedPaths, writeNukeMarker } from "@shared/nuke";

export const nuking = process.argv.includes(`--${NUKE_SWITCH}`);

export function finishNuke(
  files: readonly { readonly path: string; readonly why: string }[],
): never {
  for (const { path, why } of files)
    console.log(`[nuke] left: ${path}: ${why}`);
  process.exit(files.length > 0 ? NUKE_EXIT.marked : NUKE_EXIT.finished);
}

export async function runNuke(facts: HostFacts): Promise<void> {
  try {
    const { left } = await Graph.run(nukeHost);
    writeNukeMarker(facts.userDataPath, nukedPaths(facts.logsPath));
    for (const { what, why } of left)
      console.log(`[nuke] left: ${what}: ${why}`);
    quit(false, left.length === 0 ? NUKE_EXIT.again : NUKE_EXIT.againWithLeft);
  } catch (error) {
    log.error("[nuke] could not nuke:", error);
    quit(false, 1);
  }
}
