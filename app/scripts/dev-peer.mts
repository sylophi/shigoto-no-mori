// A second dev app on this machine as its own device. It has no build of
// its own: it runs the primary's, so it needs the primary running, and
// keeps the main-process code it booted with across a primary restart.
import { spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { errorMessageOf } from "@shigomori/contracts/errors";
import {
  rendererDevServerAnswers,
  rendererDevServerUrl,
} from "./lib/portsEnvFile.mts";
import { appRoot } from "./lib/appRoot.mts";
import {
  devBundleExecutable,
  stockElectronExecutable,
  superviseChild,
} from "./lib/devBundle.mts";
import {
  applyDevProfileFlags,
  devProfileEnv,
  parsePositionalDevProfile,
} from "./lib/devProfile.mts";

function die(message: string): never {
  console.error(`[dev-peer] ${message}`);
  process.exit(1);
}

// A stale override would resolve the stock Electron to a foreign build.
delete process.env.ELECTRON_OVERRIDE_DIST_PATH;

try {
  const { profile, args } = parsePositionalDevProfile(process.argv.slice(2));

  // Forge bakes the vite server's URL into the build, so its chunks are
  // checked for this worktree's port.
  const buildDir = join(appRoot, ".vite", "build");
  const build = join(buildDir, "index.js");
  if (!existsSync(build)) {
    die(
      "no dev build at .vite/build/index.js. Start the primary dev app first " +
        "(`pnpm start`): the peer runs from its build and its vite server.",
    );
  }
  const devServerUrl = rendererDevServerUrl();
  if (devServerUrl !== undefined) {
    const builtFor = readdirSync(buildDir).some(
      (file) =>
        file.endsWith(".js") &&
        readFileSync(join(buildDir, file), "utf8").includes(devServerUrl),
    );
    if (!builtFor) {
      die(
        `.vite/build was not built for the dev server at ${devServerUrl}` +
          " (a packaging run or a port change since). Restart `pnpm start`.",
      );
    }
    if (!(await rendererDevServerAnswers())) {
      die(
        `the renderer dev server at ${devServerUrl} does not answer. Is the ` +
          "primary dev app (`pnpm start`) running?",
      );
    }
  }

  applyDevProfileFlags(profile, args);

  const env = { ...process.env, ...devProfileEnv(profile) };
  // Would boot Electron as plain node.
  delete env.ELECTRON_RUN_AS_NODE;
  // Ubuntu 24.04+ refuses Chromium's sandbox to an Electron in node_modules.
  if (process.platform === "linux") env.ELECTRON_DISABLE_SANDBOX = "1";

  console.log(
    `[dev-peer] profile ${profile.name}: data dir ${profile.dataDir}, userData ${profile.userData}`,
  );
  const child = spawn(
    devBundleExecutable() ?? stockElectronExecutable(),
    [appRoot],
    { cwd: appRoot, stdio: "inherit", env },
  );
  superviseChild(child, "Electron");
} catch (error) {
  die(errorMessageOf(error));
}
