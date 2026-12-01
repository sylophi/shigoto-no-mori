import { existsSync } from "node:fs";
import * as Effect from "effect/Effect";
import { CLI_DIST_DIR, cliBinaryName } from "@shared/packaging/cliDist.mts";
import { bundledBinaryPath } from "@shared/packaging/bundledBinary.mts";
import * as HostFacts from "@host/lib/HostFacts";

// Probed on every read so a binary built after launch is picked up.
export const cliBinaryOf = (
  facts: HostFacts.HostFacts["Service"],
): string | null => {
  const binary = bundledBinaryPath(
    facts,
    CLI_DIST_DIR,
    cliBinaryName(facts.flavor),
  );
  return existsSync(binary) ? binary : null;
};

export const requireCliBinary = Effect.flatMap(HostFacts.HostFacts, (facts) => {
  const binary = cliBinaryOf(facts);
  return binary === null
    ? Effect.die(
        new Error(
          "The sm binary is missing. Run `pnpm cli:build --dev` (dev) or reinstall the app.",
        ),
      )
    : Effect.succeed(binary);
});
