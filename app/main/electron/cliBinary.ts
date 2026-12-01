import { flavor } from "../flavor";
import { CLI_DIST_DIR, cliBinaryName } from "@shared/packaging/cliDist.mts";
import { bundledBinaryResolver } from "@shared/packaging/bundledBinary.mts";
import { appPlace } from "./appPlace";

const cliBinaryPath = bundledBinaryResolver(
  appPlace,
  CLI_DIST_DIR,
  cliBinaryName(flavor),
);

export function requireCliBinary(): string {
  const binary = cliBinaryPath();
  if (binary === null) {
    throw new Error(
      "The sm binary is missing. Run `pnpm cli:build --dev` (dev) or reinstall the app.",
    );
  }
  return binary;
}
